# VeriWaste OS Local Mac mini Operations

## FileVault & Reboot Recovery Note
If FileVault full-disk encryption is enabled on the Mac mini, macOS will pause at the pre-boot unlock screen after a power loss or reboot until a local administrator unlocks the boot volume (or an authorized MDM/Recovery key unlocks it via `fdesetup authrestart` for planned reboots).

Once the volume is unlocked:
- **User LaunchAgents (`~/Library/LaunchAgents`)** start when the operator session logs in (enable automatic login only on physically secured pilot hosts, or move services to `/Library/LaunchDaemons` with a dedicated non-root service account).
- Substitute `__ROOT_DIR__` in `ops/local/launchd/*.plist.tmpl` with `/Users/armandosilva/Projects/waste` before copying to `~/Library/LaunchAgents/` and loading with `launchctl bootstrap gui/$(id -u) <plist>`.

## Trusting the Local CA on macOS & iPadOS
1. Run `ops/local/tls.sh` (or `make bootstrap`) to generate `.local/certs/ca.crt` and `.local/certs/server.crt`.
2. On macOS: `sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain .local/certs/ca.crt`
3. On iPadOS Safari (LAN access): AirDrop `.local/certs/ca.crt` to the iPad, install the profile in Settings -> General -> VPN & Device Management, then enable full trust in Settings -> General -> About -> Certificate Trust Settings.

## Worker Heartbeat Watchdog
The worker updates `worker_heartbeats` periodically; `/health/ready` checks that the latest heartbeat is within 2 intervals and surfaces a warning if stale.
