import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  ConfirmFieldObservationRequest,
  ConfirmFieldObservationResponse,
  CreateFieldSessionRequest,
  CreateUploadGrantRequest,
  CreateUploadGrantResponse,
  FieldCaptureSession,
  FieldSessionDetailResponse,
  FinalizeFieldSessionResponse,
  IngestCaptureEventRequest,
  IngestCaptureEventResponse,
  Site,
  UploadResponse,
} from '@veriwaste/contracts';
import type { FieldScanApiAdapter } from '../src/adapters.js';
import { CaptureSession } from '../src/CaptureSession.js';
import { ChunkedOfflineQueue, MemoryIDBAdapter } from '../src/idbQueue.js';
import { FieldSessionController, type MediaDevicesLike } from '../src/sessionController.js';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const SITE_ID = '33333333-3333-4333-8333-333333333333';

const TEST_SITE: Site = {
  id: SITE_ID,
  org_id: ORG_ID,
  vendor_account_number: 'ACC-001',
  vendor_name: 'Recology SF',
  name: 'Dock A',
  address_line1: '100 Main St',
  city: 'San Francisco',
  state: 'CA',
  postal_code: '94105',
  customer_class: 'commercial',
  has_compactor: false,
  bins_config: [],
  service_config: {
    weekend_service: false,
    excess_cardboard_basis: null,
    service_days: ['Mon'],
    evergreen_notice_days: 60,
    renewal_effective_date: null,
    credit_window_days: 30,
    proration_weight: 1,
  },
  effective_from: '2026-01-01',
  effective_to: null,
  created_at: '2026-01-01T00:00:00Z',
};

class MinimalDomNode {
  public readonly nodeType: number;
  public readonly tagName: string;
  public readonly nodeName: string;
  public childNodes: MinimalDomNode[] = [];
  public parentNode: MinimalDomNode | null = null;
  public style: Record<string, string> = {};
  public attributes = new Map<string, string>();
  public eventListeners = new Map<string, Array<(ev: unknown) => void>>();
  public value = '';
  public checked = false;
  public disabled = false;
  private _text = '';

  constructor(nodeType: number, tagName = '') {
    this.nodeType = nodeType;
    this.tagName = tagName.toUpperCase();
    this.nodeName = this.tagName;
  }

  get ownerDocument() {
    return (globalThis as { document?: unknown }).document;
  }
  get options() {
    return this.childNodes.filter((c) => c.tagName === 'OPTION');
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return this.parentNode.childNodes[idx + 1] ?? null;
  }
  appendChild(child: MinimalDomNode) {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  insertBefore(child: MinimalDomNode, ref: MinimalDomNode | null) {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this;
    if (idx === -1) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }
  removeChild(child: MinimalDomNode) {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
  }
  addEventListener(type: string, fn: (ev: unknown) => void) {
    const list = this.eventListeners.get(type) ?? [];
    list.push(fn);
    this.eventListeners.set(type, list);
  }
  removeEventListener(type: string, fn: (ev: unknown) => void) {
    const list = this.eventListeners.get(type) ?? [];
    this.eventListeners.set(
      type,
      list.filter((f) => f !== fn)
    );
  }
  set nodeValue(v: string) {
    this._text = String(v ?? '');
  }
  get nodeValue() {
    return this._text;
  }
  set textContent(v: string) {
    this._text = String(v ?? '');
  }
  get textContent(): string {
    if (this.nodeType === 3) return this._text;
    return this.childNodes.length > 0
      ? this.childNodes.map((c) => c.textContent).join('')
      : this._text;
  }
  focus() {}
  getContext() {
    return null;
  }
}

function findButtons(node: MinimalDomNode, out: MinimalDomNode[] = []): MinimalDomNode[] {
  if (node.tagName === 'BUTTON') out.push(node);
  for (const ch of node.childNodes) findButtons(ch, out);
  return out;
}

function getReactOnClick(btn: MinimalDomNode): (() => Promise<void> | void) | undefined {
  const rec = btn as unknown as Record<string, { onClick?: () => Promise<void> | void }>;
  const propKey = Object.keys(rec).find((k) => k.startsWith('__reactProps$'));
  return propKey ? rec[propKey]?.onClick : undefined;
}

describe('CaptureSession MediaRecorder PTT UI regression', () => {
  const g = globalThis as Record<string, unknown>;
  const prevDoc = g.document;
  const prevWin = g.window;
  const prevMediaRecorder = g.MediaRecorder;
  const prevIsSecureContext = g.isSecureContext;
  const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;

  afterEach(() => {
    g.document = prevDoc;
    g.window = prevWin;
    g.MediaRecorder = prevMediaRecorder;
    g.isSecureContext = prevIsSecureContext;
    g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  });

  it('persists non-empty audio artifact when starting and stopping PTT via <CaptureSession /> UI buttons', async () => {
    const fakeDoc: Record<string, unknown> = {
      nodeType: 9,
      createElement: (tag: string) => new MinimalDomNode(1, tag),
      createElementNS: (_ns: string, tag: string) => new MinimalDomNode(1, tag),
      createTextNode: (txt: string) => {
        const n = new MinimalDomNode(3);
        n.nodeValue = txt;
        return n;
      },
      createComment: (txt: string) => {
        const n = new MinimalDomNode(8);
        n.nodeValue = txt;
        return n;
      },
      addEventListener() {},
      removeEventListener() {},
      visibilityState: 'visible',
      documentElement: new MinimalDomNode(1, 'html'),
      body: new MinimalDomNode(1, 'body'),
    };
    fakeDoc.activeElement = fakeDoc.body;

    const fakeWindow: Record<string, unknown> = {
      document: fakeDoc,
      addEventListener() {},
      removeEventListener() {},
      location: { protocol: 'https:', hostname: 'example.com' },
      isSecureContext: true,
      HTMLIFrameElement: class HTMLIFrameElement {},
    };
    fakeDoc.defaultView = fakeWindow;

    g.document = fakeDoc;
    g.window = fakeWindow;
    g.isSecureContext = true;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    class FakeMediaRecorder {
      public static isTypeSupported(mime: string) {
        return mime === 'audio/webm';
      }
      public state = 'inactive';
      public mimeType: string;
      public ondataavailable: ((ev: { data: { size: number; type: string; arrayBuffer: () => Promise<ArrayBuffer> } }) => void) | null = null;
      public onstop: (() => void) | null = null;
      public onerror: ((ev: unknown) => void) | null = null;

      constructor(_stream: unknown, opts?: { mimeType?: string }) {
        this.mimeType = opts?.mimeType ?? 'audio/webm';
      }
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
        this.ondataavailable?.({
          data: {
            size: bytes.byteLength,
            type: this.mimeType,
            arrayBuffer: async () => bytes.buffer.slice(0),
          },
        });
        this.onstop?.();
      }
    }
    g.MediaRecorder = FakeMediaRecorder;

    const ingested: IngestCaptureEventRequest[] = [];
    const adapter: FieldScanApiAdapter = {
      surface: 'veriwaste_web',
      apiOrigin: 'https://synthetic.example.test',
      getMe: async () => {
        throw new Error('unused');
      },
      listSites: async () => [TEST_SITE],
      createFieldSession: async (req: CreateFieldSessionRequest): Promise<FieldCaptureSession> => ({
        id: '55555555-5555-4555-8555-555555555555',
        org_id: ORG_ID,
        site_id: req.site_id,
        operator_user_id: USER_ID,
        bin_id: req.bin_id ?? null,
        batch_ref: req.batch_ref ?? null,
        client_session_key: req.client_session_key,
        run_profile: 'synthetic_local',
        app_surface: 'veriwaste_web',
        app_version: '1.0.0',
        status: 'active',
        device_started_at: req.device_started_at,
        server_started_at: req.device_started_at,
        device_ended_at: null,
        server_ended_at: null,
        expected_version: 1,
        metadata: {},
        created_at: req.device_started_at,
        updated_at: req.device_started_at,
      }),
      ingestCaptureEvent: async (
        sessionId: string,
        req: IngestCaptureEventRequest
      ): Promise<IngestCaptureEventResponse> => {
        ingested.push(req);
        return {
          event: {
            id: '99999999-9999-4999-8999-999999999999',
            org_id: ORG_ID,
            site_id: SITE_ID,
            session_id: sessionId,
            seq: req.seq,
            idempotency_key: req.idempotency_key,
            device_timestamp_utc: req.device_timestamp_utc,
            server_received_at: req.device_timestamp_utc,
            monotonic_offset_ms: req.monotonic_offset_ms,
            clock_skew_ms: 0,
            clock_skew_warning: false,
            source_mode: req.source_mode,
            event_type: req.event_type,
            payload_sha256: req.payload_sha256 ?? null,
            state: 'processed',
            payload: req.payload ?? {},
            created_at: req.device_timestamp_utc,
          },
          artifact: null,
          missing_seqs: [],
          queued_job_id: null,
          deduplicated: false,
        };
      },
      finalizeFieldSession: async (): Promise<FinalizeFieldSessionResponse> => {
        throw new Error('unused');
      },
      getFieldSession: async (): Promise<FieldSessionDetailResponse> => {
        throw new Error('unused');
      },
      createUploadGrant: async (req: CreateUploadGrantRequest): Promise<CreateUploadGrantResponse> => ({
        object_id: '88888888-8888-4888-8888-888888888888',
        upload_token: 'tok',
        upload_url: '/upload',
        expires_at: '2026-12-03T00:00:00Z',
        expected_byte_size: req.expected_byte_size,
        expected_sha256: req.expected_sha256,
        object_status: 'staging',
      }),
      uploadWithGrant: async (p): Promise<UploadResponse> => ({
        object_id: '88888888-8888-4888-8888-888888888888',
        sha256: p.grant.expected_sha256,
        mime_type: p.mimeType,
        byte_size: (p.blob as Uint8Array).byteLength,
        object_status: 'available',
      }),
      confirmFieldObservation: async (
        _id: string,
        _req: ConfirmFieldObservationRequest
      ): Promise<ConfirmFieldObservationResponse> => {
        throw new Error('unused');
      },
    };

    const fakeMediaDevices: MediaDevicesLike = {
      async getUserMedia() {
        return { getTracks: () => [{ kind: 'audio', stop() {} }] };
      },
    };

    const controller = new FieldSessionController({
      adapter,
      queue: new ChunkedOfflineQueue({ adapter: new MemoryIDBAdapter() }),
      orgId: ORG_ID,
      userId: USER_ID,
      sites: [TEST_SITE],
      online: true,
      isHttpsSecure: true,
      mediaDevices: fakeMediaDevices,
    });
    await controller.startSession();

    const container = new MinimalDomNode(1, 'div');
    (fakeDoc.body as MinimalDomNode).appendChild(container);
    const root = createRoot(container as unknown as Element);

    try {
      await act(async () => {
        root.render(createElement(CaptureSession, { controller }));
      });

      const startBtn = findButtons(container).find((b) =>
        b.textContent.includes('Push-to-Talk Audio')
      );
      expect(startBtn).toBeDefined();

      await act(async () => {
        await getReactOnClick(startBtn!)?.();
      });
      await new Promise((r) => setTimeout(r, 25));

      expect(controller.getState().audio_state).toBe('listening');

      const stopBtn = findButtons(container).find((b) => b.textContent.includes('Stop Audio'));
      expect(stopBtn).toBeDefined();

      await act(async () => {
        await getReactOnClick(stopBtn!)?.();
      });

      const audioEvents = ingested.filter((e) => e.event_type === 'audio_recorded');
      expect(audioEvents).toHaveLength(1);
      expect(audioEvents[0]?.artifact?.byte_size).toBe(8);
      expect(audioEvents[0]?.artifact?.duration_ms).toBeGreaterThan(0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      controller.dispose();
    }
  });
});
