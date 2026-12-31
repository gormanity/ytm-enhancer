# YTM Enhancer CLI

`ytme` is the first-party command-line Connected App for YTM Enhancer.

The CLI does not read YouTube Music pages, authenticate with YouTube, or play
audio directly. It talks to the YTM Enhancer browser extension through the same
connector protocol used by YTM Menu Bar.

## Install with Homebrew

If you installed manually, run the manual uninstaller before switching to
Homebrew.

```sh
brew install gormanity/tap/ytme
ytme setup
```

In the YTM Enhancer extension, enable **Connected Apps** and **YTM Enhancer
CLI**, then run `ytme doctor` to check the connection.

Homebrew upgrades the host through its stable `opt` path. If you registered the
host with the original 0.1.1 formula, run `ytme setup` once after upgrading.
Reconnect the CLI in Connected Apps to load the updated host.

## Install with mise

For releases containing `packslip.cli.sigstore.json`, install the signed CLI
package and register the browser native host:

```sh
mise use -g packslip:github.com/gormanity/ytm-enhancer/cli@latest
ytme setup
```

The original `cli-v0.1.0` release predates Packslip. If switching from a manual
installation, run its uninstaller first. Setup copies the native host to a
stable user data directory and registers it with supported browsers. It leaves
the `ytme` command under mise's control.

`ytme setup` runs without prompting or opening a browser. It prints a link to
[install YTM Enhancer](https://gormanity.github.io/ytm-enhancer/#install) if
needed. A disconnected CLI can also mean the browser is closed or the connector
is disabled.

In YTM Enhancer, open **Connected Apps** and enable both **Connected Apps** and
**YTM Enhancer CLI**. Keep the browser running and run `ytme doctor`.

Run `ytme setup` again after upgrading or switching CLI versions. Restart the
browser to pick up the new host. To remove browser integration, run
`~/.local/share/ytm-enhancer-cli/uninstall.sh` (or the path printed by setup)
before removing the tool from mise.

## Install manually

Download the current package for macOS or Linux from:

`https://gormanity.github.io/ytm-enhancer/cli/`

Packages are available for x64 and arm64. Extract the archive and run:

```sh
./install.sh
```

The installer copies prebuilt `ytme` and `ytme-native-host` binaries into your
user data directory, links `ytme` into `~/.local/bin`, and installs native
messaging manifests for supported browsers. It does not require Go, `sudo`, or
system-wide changes.

Remove the packaged CLI with:

```sh
~/.local/share/ytm-enhancer-cli/uninstall.sh
```

## Commands

```sh
ytme help
ytme --version
ytme status
ytme status --json
ytme now
ytme play
ytme pause
ytme toggle
ytme next
ytme prev
ytme previous
ytme seek 1:23
ytme seek +10
ytme seek -5
ytme shuffle
ytme repeat
ytme open
ytme focus
ytme watch
ytme watch --lines
ytme watch --json --count 3
ytme doctor
ytme doctor --verbose
ytme daemon status
ytme daemon status --verbose
ytme daemon start
ytme daemon stop
```

`ytme open` and `ytme focus` both bring an existing YouTube Music tab forward or
open YouTube Music when no tab exists.

`ytme daemon status` is equivalent to `ytme doctor`. `ytme daemon stop` asks the
native host to exit cleanly.

`ytme daemon start` verifies whether the native host is already running. If it
is not running, the command explains how to reconnect it from the Connected Apps
card because the browser extension owns native messaging startup.

`ytme doctor` reports a compact health summary using `OK`, `WARN`, and `INFO`
lines for the connector, YouTube Music tab detection, playback cache state, and
versions. Status labels are colorized in interactive terminals and remain plain
text when output is redirected or `NO_COLOR` is set. Use `ytme doctor --verbose`
for connector IDs, native host names, and lower-level protocol details.

`ytme watch` renders a live terminal status with the current track, a progress
bar, elapsed time, and total duration. When output is redirected, it falls back
to line-oriented updates for meaningful playback changes. Add `--lines` to force
line output, `--json` for newline-delimited JSON, `--interval 500ms` to adjust
polling, or `--count 3` to stop after a fixed number of rendered or emitted
updates.

## Local Development

Contributors can build and install the native host manifests and `ytme` command
from a local checkout:

```sh
apps/cli/scripts/install-native-hosts.sh
```

Then open the extension popup, enable Connected Apps, and run the command
printed by the installer, for example:

```sh
ytme doctor
```

Uninstall the local CLI host and managed `ytme` symlink:

```sh
apps/cli/scripts/uninstall-native-hosts.sh
```

The scripts install `ytme` to `~/.local/bin` by default. If that directory is
not on `PATH`, the installer prints the full command path to use instead. Set
`YTME_BIN_DIR` to choose another directory.

On Linux, the installer writes user-level native messaging manifests for Google
Chrome, Chromium, Microsoft Edge, Brave, and Firefox. Chromium-family manifests
use `${XDG_CONFIG_HOME:-~/.config}`. Firefox uses
`~/.mozilla/native-messaging-hosts`.

## Architecture

```text
ytme command
  -> local Unix socket
  -> ytme-native-host
  -> browser native messaging
  -> YTM Enhancer connector host
  -> centralized playback APIs
```

`ytme-native-host` is started by the browser when Connected Apps is enabled.
Short-lived CLI commands fail clearly if the native host is not running. If the
native host was stopped manually while Connected Apps remains enabled, open YTM
Enhancer > Connected Apps and use Reconnect CLI from the CLI card if the action
appears.
