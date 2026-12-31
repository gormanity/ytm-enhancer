import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { NATIVE_MESSAGING_HOST_NAME } from "@/core/connectors/native-messaging-transport";

const appRoot = resolve(process.cwd(), "apps/menu-bar");

function read(relativePath: string): string {
  return readFileSync(resolve(appRoot, relativePath), "utf-8");
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(read(relativePath)) as T;
}

function sha256Prefix(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

function toPosixPath(path: string): string {
  return path.replaceAll("\\", "/");
}

function listFiles(dir: string): string[] {
  const absolute = resolve(appRoot, dir);
  return readdirSync(absolute).flatMap((entry) => {
    if (entry === ".build") return [];
    const path = join(absolute, entry);
    const relativePath = toPosixPath(relative(appRoot, path));
    return statSync(path).isDirectory()
      ? listFiles(relativePath)
      : relativePath;
  });
}

describe("menu bar connector app scaffold", () => {
  it("defines a native Swift menu bar executable", () => {
    const manifest = read("Package.swift");

    expect(manifest).toContain("YTMMenuBarConnector");
    expect(manifest).toContain("AppKit");
    expect(manifest).not.toContain("Electron");
    expect(manifest).not.toContain("Tauri");
  });

  it("speaks the connector protocol over native messaging stdio", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain(NATIVE_MESSAGING_HOST_NAME);
    expect(sources).toContain("connector.hello");
    expect(sources).toContain("connector.subscribe");
    expect(sources).toContain("playback.getState");
    expect(sources).toContain("playback.action");
    expect(sources).toContain("playback.seek");
    expect(sources).toContain("ytm.focus");
    expect(sources).toContain("playback.state");
    expect(sources).toContain("FileHandle.standardInput");
    expect(sources).toContain("FileHandle.standardOutput");
  });

  it("separates direct menu bar launches from native messaging host launches", () => {
    const mainSource = read("Sources/YTMMenuBarConnector/main.swift");
    const launchSource = read(
      "Sources/YTMMenuBarConnector/NativeMessagingLaunch.swift",
    );
    const connectionSource = read(
      "Sources/YTMMenuBarConnector/ConnectorConnection.swift",
    );

    expect(connectionSource).toContain("protocol ConnectorConnection");
    expect(mainSource).toContain("hasNativeMessagingPipe");
    expect(mainSource).toContain("hasExistingMenuBarInstance");
    expect(mainSource).toContain("BridgeUiConnection");
    expect(mainSource).toContain("NativeMessagingRelay");
    expect(mainSource).toContain('"Waiting for YTM Enhancer"');
    expect(launchSource).toContain("fstat");
    expect(launchSource).toContain("S_IFIFO");
    expect(launchSource).toContain("S_IFSOCK");
    expect(launchSource).toContain("runningApplications");
  });

  it("bridges browser-launched native hosts into an existing menu bar UI", () => {
    const bridgeSource = read(
      "Sources/YTMMenuBarConnector/MenuBarBridge.swift",
    );
    const relaySource = read(
      "Sources/YTMMenuBarConnector/NativeMessagingRelay.swift",
    );

    expect(bridgeSource).toContain("AF_UNIX");
    expect(bridgeSource).toContain("sockaddr_un");
    expect(bridgeSource).toContain("MenuBarBridgeServer");
    expect(bridgeSource).toContain("MenuBarBridgeClient");
    expect(bridgeSource).toContain("BridgeUiConnection");
    expect(bridgeSource).toContain("lastHelloMessage");
    expect(bridgeSource).toContain("flushPendingMessages");
    expect(relaySource).toContain("nativeConnection.start");
    expect(relaySource).toContain("bridgeClient.start");
    expect(relaySource).toContain("nativeConnection.send");
    expect(relaySource).toContain("bridgeClient.send");
  });

  it("preserves the first browser owner and rejects later bridge claims", () => {
    const bridgeSource = read(
      "Sources/YTMMenuBarConnector/MenuBarBridge.swift",
    );
    const launchSource = read(
      "Sources/YTMMenuBarConnector/NativeMessagingLaunch.swift",
    );
    const nativeConnectionSource = read(
      "Sources/YTMMenuBarConnector/NativeMessagingConnection.swift",
    );
    const protocolSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );
    const mainSource = read("Sources/YTMMenuBarConnector/main.swift");

    expect(bridgeSource).toContain('"bridge.claim"');
    expect(bridgeSource).toContain('"bridge.accepted"');
    expect(bridgeSource).toContain('"bridge.busy"');
    expect(bridgeSource).toContain("activeOwnerName");
    expect(bridgeSource).toContain("reserve(ownerName:");
    expect(bridgeSource).toContain("clientHandle != nil");
    expect(bridgeSource).toContain("hasBridgeOwnership");
    expect(bridgeSource).not.toContain(
      "clientHandle?.closeFile()\n    let handle",
    );
    expect(launchSource).toContain("browserSourceHint");
    expect(nativeConnectionSource).toContain("sendImmediately");
    expect(protocolSource).toContain('"code": "app_busy"');
    expect(protocolSource).toContain(
      "Disconnect that browser before connecting here.",
    );
    expect(mainSource).toContain("emitAppBusy");
    expect(mainSource).toContain("reservation.reserve(ownerName:");
    expect(mainSource).toContain("NSApplication.shared.terminate(nil)");
    expect(mainSource).toContain(
      "bridge UI startup lost ownership; terminating duplicate menu",
    );
  });

  it("writes local debug logs for connector diagnostics", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain("NativeAppLogger");
    expect(sources).toContain("YTM_MENU_BAR_LOG_PATH");
    expect(sources).toContain("/tmp/ytm-menu-bar-connector.log");
    expect(sources).toContain("received message");
    expect(sources).toContain("sending message");
    expect(sources).toContain("playback state");
    expect(sources).toContain('"repeat=\\(state.repeatMode ?? "nil")"');
    expect(sources).toContain('case "connector.bootstrap"');
  });

  it("can add Chromium manifest directories for browser-profile QA", () => {
    const installer = read("scripts/install-native-hosts.sh");

    expect(installer).toContain("YTM_ENHANCER_EXTRA_CHROMIUM_MANIFEST_DIRS");
    expect(installer).toContain("EXTRA_CHROMIUM_MANIFEST_DIRS");
    expect(installer).toContain('write_chromium_manifest "$manifest_dir"');
  });

  it("can add Firefox manifests to browser-profile QA directories", () => {
    const installer = read("scripts/install-native-hosts.sh");
    const smoke = read("../../scripts/macos-qa/menu-bar-button-smoke.sh");
    const e2e = read("../../tests/e2e/menu-bar-connector.spec.ts");

    expect(installer).toContain("YTM_ENHANCER_EXTRA_FIREFOX_MANIFEST_DIRS");
    expect(installer).toContain("EXTRA_FIREFOX_MANIFEST_DIRS");
    expect(installer).toContain('write_firefox_manifest "$manifest_dir"');
    expect(e2e).toContain("YTM_ENHANCER_EXTRA_FIREFOX_MANIFEST_DIRS");
    expect(e2e).toContain('projectName === "firefox"');
    expect(smoke).toContain('project="${YTME_MENU_BAR_E2E_PROJECT');
  });

  it("restores pre-existing menu bar QA state after every smoke", () => {
    const smoke = read("../../scripts/macos-qa/menu-bar-button-smoke.sh");

    expect(smoke).toContain("snapshot_existing_state");
    expect(smoke).toContain("restore_existing_state");
    expect(smoke).toContain("trap restore_existing_state EXIT");
    expect(smoke).toContain("NativeMessagingHosts");
    expect(smoke).toContain("preexisting-apps");
    expect(smoke).toContain("qa-pids");
    expect(smoke).toContain("kill -KILL");
    expect(smoke).toContain('open -n "$app_path"');
    expect(smoke).toContain("--workers=1");
  });

  it("retries transient startup playback state errors", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain("Waiting for YouTube Music");
    expect(sources).toContain("schedulePlaybackStateRetry");
    expect(sources).toContain("isPlaybackStateRequestError");
    expect(sources).toContain("Receiving end does not exist");
    expect(sources).toContain("playback state retry scheduled");
  });

  it("marks playback state stale when live updates stop arriving", () => {
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");

    expect(appSource).toContain("playbackStateStaleTimeoutSeconds");
    expect(appSource).toContain("staleProgressToleranceSeconds");
    expect(appSource).toContain("lastAcceptedPlaybackState");
    expect(appSource).toContain("isPlaybackStateStale");
    expect(appSource).toContain("schedulePlaybackStateStaleTimeout");
    expect(appSource).toContain("markPlaybackStateStale");
    expect(appSource).toContain("shouldKeepStalePlaybackState");
    expect(appSource).toContain("samePlaybackItem");
    expect(appSource).toContain("playback state still stale");
    expect(appSource).toContain("clearPlaybackStateStaleTimeout");
    expect(viewSource).toContain("setStalePlaybackState");
    expect(viewSource).toContain('"Waiting for playback updates..."');
    expect(viewSource).toContain("MenuBarStyle.staleText");
    expect(viewSource).toContain("setCurrentPlaybackDimmed");
    expect(viewSource).toContain("emphasizeStaleStatusStyle");
    expect(viewSource).toContain("restoreMetadataStatusStyle");
    expect(viewSource).toContain("titleTextView.setDimmed");
    expect(viewSource).toContain("artworkView.setDimmed");
    expect(viewSource).toContain("controlsView.setPlaybackControlsDimmed");
  });

  it("uses custom Mini Player-style menu views for playback status and controls", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain("MenuBarNowPlayingView");
    expect(sources).toContain("MenuBarControlsView");
    expect(sources).toContain("progressFill");
    expect(sources).toContain("artworkView");
    expect(sources).not.toContain('NSMenuItem(title: "Previous"');
  });

  it("makes the menu bar progress bar seekable", () => {
    const protocolSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");

    expect(protocolSource).toContain("static func playbackSeek");
    expect(protocolSource).toContain('"type": "playback.seek"');
    expect(appSource).toContain("menu.onSeek");
    expect(appSource).toContain("sendSeek");
    expect(viewSource).toContain("MenuBarSeekBarView");
    expect(viewSource).toContain("onSeek");
    expect(viewSource).toContain("mouseDown");
    expect(viewSource).toContain("mouseDragged");
    expect(viewSource).toContain("setSeekEnabled");
  });

  it("drives seek through the desktop menu bar smoke", () => {
    const e2e = read("../../tests/e2e/menu-bar-connector.spec.ts");

    expect(e2e).toContain("clickMenuBarSeek");
    expect(e2e).toContain("expectFixtureEventPrefix");
    expect(e2e).toContain('"seek-change:"');
    expect(e2e).toContain('toContain("3:33")');
  });

  it("adds a state-aware menu action for opening or focusing YouTube Music", () => {
    const protocolSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );

    expect(protocolSource).toContain("ytm:focus");
    expect(protocolSource).toContain("static func focusYouTubeMusic");
    expect(protocolSource).toContain("static func ytmStatusRequest");
    expect(protocolSource).toContain('"type": "ytm.focus"');
    expect(protocolSource).toContain('"type": "ytm.getStatus"');
    expect(appSource).toContain("menu.onFocusYouTubeMusic");
    expect(appSource).toContain("sendFocusYouTubeMusic");
    expect(appSource).toContain('"https://music.youtube.com/"');
    expect(appSource).toContain("NSWorkspace.shared.open");
    expect(appSource).toContain('case "ytm.status"');
    expect(appSource).toContain("setYouTubeMusicTabAvailable");
    expect(controllerSource).toContain("onFocusYouTubeMusic");
    expect(controllerSource).toContain('title: "Open YouTube Music"');
    expect(controllerSource).toContain('"Open YouTube Music"');
    expect(controllerSource).toContain("setYouTubeMusicTabAvailable");
    expect(controllerSource).toContain("menu.addItem(focusItem)");
  });

  it("shows clearer unavailable states in the menu bar app", () => {
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");

    expect(appSource).toContain("userFacingStatus");
    expect(appSource).toContain('"Connected Apps disabled"');
    expect(appSource).toContain('"Connector disabled"');
    expect(appSource).toContain('"Reconnecting..."');
    expect(appSource).toContain('case "connector_not_registered":');
    expect(appSource).toContain('"Update required"');
    expect(appSource).toContain("isMissingYouTubeMusicTabError");
    expect(appSource).toContain('"No YTM tab"');
    expect(appSource).toContain('"No YouTube Music tab"');
    expect(viewSource).toContain("isUnavailablePlaybackState");
    expect(viewSource).toContain('"No track loaded"');
    expect(viewSource).toContain("controlsView.setPlaybackControlsDimmed");
    expect(viewSource).toContain("private let controlStatusIconView");
    expect(viewSource).toContain("private let controlStatusLabel");
    expect(viewSource).toContain("MenuBarCenteredTextFieldCell");
    expect(viewSource).toContain("showControlStatus(");
    expect(viewSource).toContain("controlStatusIconName(for: status)");
    expect(viewSource).toContain('"exclamationmark.triangle.fill"');
    expect(viewSource).toContain("isNeutralConnectionStatus");
    expect(viewSource).toContain(
      "let statusCenterY = (seekBarView.frame.maxY + nextTrackDivider.frame.minY) / 2",
    );
    expect(viewSource).toContain(
      "let visibleLabelWidth = min(maximumLabelWidth, measuredLabelWidth)",
    );
    expect(viewSource).toContain(
      "let labelWidth = min(maximumLabelWidth, measuredLabelWidth + 12)",
    );
    expect(viewSource).toContain('artistYearTextView.stringValue = ""');
    expect(viewSource).toContain("controlsView.isHidden = true");
    expect(viewSource).toContain("hideControlStatus()");
  });

  it("matches Mini Player playback controls in the menu bar view", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain("shuffleButton");
    expect(sources).toContain("previousButton");
    expect(sources).toContain("playPauseButton");
    expect(sources).toContain("nextButton");
    expect(sources).toContain("repeatButton");
    expect(sources).toContain("MenuBarControlIcon.shuffle");
    expect(sources).toContain("MenuBarControlIcon.repeat");
    expect(sources).toContain("repeatIcon");
    expect(sources).toContain("setActive(");
    expect(sources).toContain("MenuBarStyle.controlHoverBackground");
    expect(sources).toContain("background = .clear");
    expect(sources).toContain("tintColor = MenuBarStyle.controlPrimaryTint");
    expect(sources).not.toContain("badgeLabel");
    expect(sources).not.toContain('"Playing"');
    expect(sources).not.toContain('"Paused"');
    expect(sources).not.toContain("MenuBarStyle.accentMuted");
  });

  it("adapts the menu bar popover colors to the macOS appearance", () => {
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");
    const nowPlayingThemeSource = viewSource.match(
      /private func applyTheme\(\) \{[\s\S]+?private func configureLabel/,
    )?.[0];

    expect(controllerSource).not.toContain(".darkAqua");
    expect(nowPlayingThemeSource).toBeDefined();
    expect(nowPlayingThemeSource).not.toContain("metadataScroller.register");
    expect(viewSource).toContain("private enum MenuBarStyle");
    expect(viewSource).toContain("private static func dynamicColor");
    expect(viewSource).toContain("NSColor.labelColor");
    expect(viewSource).toContain("NSColor.secondaryLabelColor");
    expect(viewSource).toContain("NSColor.tertiaryLabelColor");
    expect(viewSource).toContain("static let controlPrimaryTint");
    expect(viewSource).toContain("static let progressTrack = dynamicColor");
    expect(viewSource).toContain("static let nextArtworkBackground");
    expect(viewSource).toContain("bestMatch(from: [.aqua, .darkAqua])");
    expect(viewSource).toContain("viewDidChangeEffectiveAppearance");
    expect(viewSource).toContain("MenuBarStyle.resolvedColor");
    expect(viewSource).toContain("MenuBarStyle.cgColor(");
    expect(viewSource).toContain("imageView.alphaValue = isDark ? 0.34 : 0.48");
  });

  it("reuses shared SVG playback control icons in the menu bar view", () => {
    const manifest = read("Package.swift");
    const sourceFiles = listFiles("Sources/YTMMenuBarConnector");
    const sources = sourceFiles.map(read).join("\n");
    const controlIconResources = [
      "playback-play.svg",
      "playback-pause.svg",
      "playback-previous.svg",
      "playback-next.svg",
      "playback-shuffle.svg",
      "playback-repeat.svg",
      "playback-repeat-one.svg",
    ];

    for (const resource of controlIconResources) {
      expect(manifest).toContain(`.copy("Resources/${resource}")`);
      expect(sourceFiles).toContain(
        `Sources/YTMMenuBarConnector/Resources/${resource}`,
      );
      expect(read(`Sources/YTMMenuBarConnector/Resources/${resource}`)).toBe(
        read(`../../packages/connector-ui-assets/playback/${resource}`),
      );
    }

    expect(sources).toContain("enum MenuBarControlIcon");
    expect(sources).toContain('resourceName: "playback-play"');
    expect(sources).toContain('resourceName: "playback-repeat-one"');
    expect(sources).toContain("enum MenuBarResources");
    expect(sources).toContain("MenuBarResources.url(forResource: resourceName");
    expect(sources).toContain("image.isTemplate = true");

    const controlsSource = sources.match(
      /final class MenuBarControlsView:[\s\S]+?private final class MenuBarArtworkView/,
    )?.[0];
    expect(controlsSource).toBeDefined();
    expect(controlsSource).not.toContain("systemSymbolName:");
    expect(controlsSource).not.toContain("setSystemSymbolName");
  });

  it("uses the native macOS music symbol for artwork placeholders", () => {
    const manifest = read("Package.swift");
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");

    const artworkViews = viewSource.match(
      /private final class MenuBarArtworkView:[\s\S]+$/,
    )?.[0];
    expect(artworkViews).toBeDefined();
    expect(
      artworkViews?.match(/systemSymbolName: "music\.note"/g),
    ).toHaveLength(2);
    expect(artworkViews).toContain("image?.isTemplate = true");
    expect(viewSource).not.toContain("MenuBarArtworkPlaceholder");
    expect(manifest).not.toContain(
      '.copy("Resources/artwork-placeholder.svg")',
    );
    expect(
      existsSync(
        resolve(
          appRoot,
          "Sources/YTMMenuBarConnector/Resources/artwork-placeholder.svg",
        ),
      ),
    ).toBe(false);
  });

  it("preserves non-square artwork aspect ratios", () => {
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");
    const artworkView = viewSource.match(
      /private final class MenuBarArtworkView:[\s\S]+?private final class MenuBarNextTrackArtworkView/,
    )?.[0];
    const nextTrackArtworkView = viewSource.match(
      /private final class MenuBarNextTrackArtworkView:[\s\S]+?private final class MenuBarIconButton/,
    )?.[0];

    expect(artworkView).toContain(
      "imageView.imageScaling = .scaleProportionallyUpOrDown",
    );
    expect(nextTrackArtworkView).toContain(
      "imageView.imageScaling = .scaleProportionallyUpOrDown",
    );
    expect(artworkView).not.toContain(".scaleAxesIndependently");
    expect(nextTrackArtworkView).not.toContain(".scaleAxesIndependently");
  });

  it("uses distinct repeat-one iconography for the menu bar repeat control", () => {
    const repeatIcon = read(
      "Sources/YTMMenuBarConnector/Resources/playback-repeat.svg",
    );
    const repeatOneIcon = read(
      "Sources/YTMMenuBarConnector/Resources/playback-repeat-one.svg",
    );
    const viewsSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");
    const controlsSource = viewsSource.match(
      /final class MenuBarControlsView:[\s\S]+?private final class MenuBarArtworkView/,
    )?.[0];
    const iconButtonSource = viewsSource.match(
      /private final class MenuBarIconButton:[\s\S]+$/,
    )?.[0];

    expect(repeatOneIcon).not.toBe(repeatIcon);
    expect(repeatOneIcon).toContain('data-icon-part="repeat-one-marker"');
    expect(repeatOneIcon).toContain('d="M12.8 15.6V8.4');
    expect(repeatOneIcon).toContain('stroke-width="1.6"');
    expect(repeatOneIcon).toContain("Repeat one");
    expect(controlsSource).toContain(
      "repeatButton.setRepeatMarker(repeatMarker(repeatMode))",
    );
    expect(controlsSource).toContain(
      'repeatMode == "one" ? MenuBarControlIcon.repeatOne : MenuBarControlIcon.repeat',
    );
    expect(controlsSource).toContain('case "all":');
    expect(controlsSource).toContain("return .dot");
    expect(iconButtonSource).toContain("enum Marker");
    expect(iconButtonSource).toContain("func setRepeatMarker");
    expect(iconButtonSource).toContain("private func drawRepeatMarker");
    expect(iconButtonSource).toContain("ovalIn: markerRect.insetBy");
    expect(controlsSource).not.toContain("return .numberOne");
    expect(iconButtonSource).not.toContain("case numberOne");
    expect(iconButtonSource).not.toContain("drawRepeatOneMarker");
    expect(iconButtonSource).not.toContain(
      "NSColor.black.withAlphaComponent(isEnabled",
    );
    expect(iconButtonSource).not.toContain(
      "NSBezierPath(ovalIn: markerRect).fill()",
    );
  });

  it("uses tint instead of persistent hover fill for active shuffle and repeat", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const iconButtonSource = sources.match(
      /private final class MenuBarIconButton:[\s\S]+$/,
    )?.[0];

    expect(iconButtonSource).toBeDefined();
    expect(sources).toContain("MenuBarStyle.controlInactiveTint");
    expect(iconButtonSource).toContain("let tintColor: NSColor");
    expect(iconButtonSource).toContain("if prominent || active || hovering");
    expect(iconButtonSource).toContain("contentTintColor = tintColor");
    expect(iconButtonSource).not.toContain(
      "background = MenuBarStyle.controlActiveBackground",
    );
  });

  it("shows artist beside year on the lower menu bar metadata line", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      'albumTextView.stringValue = state.album ?? ""',
    );
    expect(nowPlayingViewSource).toContain(
      "artistYearTextView.stringValue = formatArtistYearLine(state)",
    );
    expect(nowPlayingViewSource).toContain(
      "private func formatArtistYearLine(_ state: PlaybackState) -> String",
    );
    expect(nowPlayingViewSource).toContain("if let artist = state.artist");
    expect(nowPlayingViewSource).toContain("if let year = state.year");
    expect(nowPlayingViewSource).toContain(
      'parts.joined(separator: " \\u{00B7} ")',
    );
    expect(nowPlayingViewSource).not.toContain(
      "private func formatMetadataLines",
    );
    expect(nowPlayingViewSource).not.toContain(
      "albumTextView.stringValue = formatAlbumLine(state)",
    );
  });

  it("decodes next track metadata from connector playback state", () => {
    const protocolSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");

    expect(protocolSource).toContain("struct TrackMetadata: Decodable");
    expect(protocolSource).toContain("let nextTrack: TrackMetadata?");
    expect(appSource).toContain(
      '"nextTrack=\\(logValue(state.nextTrack?.title))"',
    );
    expect(appSource).toContain(
      '"nextTrackArtwork=\\(logValue(state.nextTrack?.artworkUrl))"',
    );
  });

  it("displays the next track below current playback and above Quit", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain("private let nextTrackLabel");
    expect(nowPlayingViewSource).toContain(
      "private let nextTrackArtworkView = MenuBarNextTrackArtworkView()",
    );
    expect(nowPlayingViewSource).toContain(
      "private let nextTrackTitleTextView",
    );
    expect(nowPlayingViewSource).toContain(
      "private let nextTrackDetailTextView",
    );
    expect(nowPlayingViewSource).toContain(
      'nextTrackLabel.stringValue = "Up Next"',
    );
    expect(nowPlayingViewSource).toContain("updateNextTrack(state.nextTrack)");
    expect(nowPlayingViewSource).toContain(
      "nextTrackTitleTextView.stringValue = title",
    );
    expect(nowPlayingViewSource).toContain(
      'nextTrackDetailTextView.stringValue = track.artist ?? ""',
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackArtworkView.update(artworkUrl: track.artworkUrl)",
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackArtworkView.showPlaceholder()",
    );
    expect(nowPlayingViewSource).toContain(
      "NSSize(width: MenuBarStyle.width, height: 252)",
    );
    expect(nowPlayingViewSource).toContain("nextTrackArtworkView.frame =");
    expect(nowPlayingViewSource).toContain("nextTrackDivider.frame =");
    expect(nowPlayingViewSource).toContain("addSubview(nextTrackArtworkView)");
    expect(nowPlayingViewSource).toContain("addSubview(nextTrackLabel)");
    expect(nowPlayingViewSource).toContain(
      "addSubview(nextTrackTitleTextView)",
    );
    expect(nowPlayingViewSource).toContain(
      "addSubview(nextTrackDetailTextView)",
    );
    expect(controllerSource).toContain("menu.addItem(nowPlayingItem)");
    expect(controllerSource).toContain("menu.addItem(.separator())");
    expect(controllerSource).toContain("menu.addItem(quitItem)");
  });

  it("renders next track artwork as a muted monochrome thumbnail", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nextTrackArtworkSource = sources.match(
      /private final class MenuBarNextTrackArtworkView:[\s\S]+?private final class MenuBarIconButton/,
    )?.[0];

    expect(nextTrackArtworkSource).toBeDefined();
    expect(nextTrackArtworkSource).toContain("NSImageView");
    expect(nextTrackArtworkSource).toContain("requestedArtworkUrl");
    expect(nextTrackArtworkSource).toContain("loadingArtworkUrl");
    expect(nextTrackArtworkSource).toContain("displayedArtworkUrl");
    expect(nextTrackArtworkSource).toContain("CIPhotoEffectMono");
    expect(nextTrackArtworkSource).toContain(
      "imageView.alphaValue = isDark ? 0.34 : 0.48",
    );
    expect(nextTrackArtworkSource).toContain(
      'imageView.layer?.compositingFilter = isDark ? "plusLighter" : nil',
    );
    expect(nextTrackArtworkSource).toContain("layer?.borderColor");
    expect(nextTrackArtworkSource).toContain("showPlaceholder()");
  });

  it("adds a circular Mini Player-style hover shadow to menu bar controls", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const iconButtonSource = sources.match(
      /private final class MenuBarIconButton:[\s\S]+$/,
    )?.[0];

    expect(iconButtonSource).toBeDefined();
    expect(sources).toContain("MenuBarStyle.controlHoverShadow");
    expect(sources).toContain("MenuBarStyle.controlHoverBorder");
    expect(iconButtonSource).toContain("layer?.masksToBounds = false");
    expect(iconButtonSource).toContain("layer?.shadowPath = CGPath(");
    expect(iconButtonSource).toContain("ellipseIn: bounds.insetBy");
    expect(iconButtonSource).toContain("layer?.shadowOpacity = shadowOpacity");
    expect(iconButtonSource).toContain(".mouseMoved");
    expect(iconButtonSource).toContain("override func mouseMoved");
    expect(iconButtonSource).toContain("updateHoverState(");
    expect(iconButtonSource).toContain("isMouseInsideBounds");
    expect(iconButtonSource).toContain(
      "let showsHoverChrome = isEnabled && (hovering || isHighlighted)",
    );
    expect(iconButtonSource).toContain("isHighlighted ? 0.42 : 0.34");
    expect(iconButtonSource).toContain("layer?.borderWidth =");
    expect(iconButtonSource).toContain(
      "MenuBarStyle.cgColor(MenuBarStyle.controlHoverBorder, for: self)",
    );
    expect(iconButtonSource).toContain(
      "MenuBarStyle.cgColor(MenuBarStyle.controlHoverShadow, for: self)",
    );
  });

  it("keeps menu bar playback controls in the same card as playback state", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      "private let controlsView = MenuBarControlsView()",
    );
    expect(nowPlayingViewSource).toContain("controlsView.frame =");
    expect(nowPlayingViewSource).toContain("addSubview(controlsView)");
    expect(controllerSource).not.toContain(
      "private let controlsView = MenuBarControlsView()",
    );
    expect(controllerSource).not.toContain("controlsItem");
    expect(controllerSource).not.toContain("menu.addItem(controlsItem)");
  });

  it("uses a compact but roomier playback control layout", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];
    const controlsViewSource = sources.match(
      /final class MenuBarControlsView:[\s\S]+?private final class MenuBarArtworkView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      "NSSize(width: MenuBarStyle.width, height: 252)",
    );
    expect(nowPlayingViewSource).toContain(
      "controlsView.frame = NSRect(x: 0, y: 111, width: bounds.width, height: 52)",
    );
    expect(controlsViewSource).toBeDefined();
    expect(controlsViewSource).toContain(
      "NSSize(width: MenuBarStyle.width, height: 52)",
    );
    expect(controlsViewSource).toContain(
      "playPauseButton.frame = NSRect(x: centerX - 24, y: 2, width: 48, height: 48)",
    );
    expect(controlsViewSource).toContain(
      "previousButton.frame = NSRect(x: centerX - 76, y: 6, width: 40, height: 40)",
    );
    expect(controlsViewSource).toContain(
      "shuffleButton.frame = NSRect(x: centerX - 124, y: 8, width: 36, height: 36)",
    );
    expect(controlsViewSource).toContain(
      "nextButton.frame = NSRect(x: centerX + 36, y: 6, width: 40, height: 40)",
    );
    expect(controlsViewSource).toContain(
      "repeatButton.frame = NSRect(x: centerX + 88, y: 8, width: 36, height: 36)",
    );
  });

  it("uses more available menu width for playback metadata", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(sources).toContain("static let contentInset: CGFloat = 18");
    expect(sources).toContain("static var currentTextX: CGFloat");
    expect(sources).toContain("static var currentTextWidth: CGFloat");
    expect(sources).toContain("static var fullWidthContentWidth: CGFloat");
    expect(sources).toContain("static var nextTrackTextX: CGFloat");
    expect(sources).toContain("static var nextTrackTextWidth: CGFloat");
    expect(nowPlayingViewSource).toContain(
      "titleTextView.frame = NSRect(x: MenuBarStyle.currentTextX, y: 4, width: MenuBarStyle.currentTextWidth, height: 24)",
    );
    expect(nowPlayingViewSource).toContain(
      "albumTextView.frame = NSRect(x: MenuBarStyle.currentTextX, y: 30, width: MenuBarStyle.currentTextWidth, height: 18)",
    );
    expect(nowPlayingViewSource).toContain(
      "seekBarView.frame = NSRect(x: MenuBarStyle.contentInset, y: 80, width: MenuBarStyle.fullWidthContentWidth, height: 9)",
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackTitleTextView.frame = NSRect(x: MenuBarStyle.nextTrackTextX, y: 206, width: MenuBarStyle.nextTrackTextWidth, height: 18)",
    );
    expect(nowPlayingViewSource).not.toContain(
      "titleTextView.frame = NSRect(x: 104",
    );
    expect(nowPlayingViewSource).not.toContain(
      "seekBarView.frame = NSRect(x: 24",
    );
    expect(nowPlayingViewSource).not.toContain("width: 190");
  });

  it("balances top and bottom padding in the menu bar playback view", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      "NSSize(width: MenuBarStyle.width, height: 252)",
    );
    expect(nowPlayingViewSource).toContain(
      "titleTextView.frame = NSRect(x: MenuBarStyle.currentTextX, y: 4, width: MenuBarStyle.currentTextWidth, height: 24)",
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackDetailTextView.frame = NSRect(x: MenuBarStyle.nextTrackTextX, y: 225, width: MenuBarStyle.nextTrackTextWidth, height: 16)",
    );
  });

  it("balances top and bottom padding within the Up Next section", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      "nextTrackLabel.frame = NSRect(x: MenuBarStyle.contentInset, y: 179, width: MenuBarStyle.fullWidthContentWidth, height: 14)",
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackArtworkView.frame = NSRect(x: MenuBarStyle.contentInset, y: 205, width: MenuBarStyle.nextTrackArtworkSize, height: MenuBarStyle.nextTrackArtworkSize)",
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackTitleTextView.frame = NSRect(x: MenuBarStyle.nextTrackTextX, y: 206, width: MenuBarStyle.nextTrackTextWidth, height: 18)",
    );
    expect(nowPlayingViewSource).toContain(
      "nextTrackDetailTextView.frame = NSRect(x: MenuBarStyle.nextTrackTextX, y: 225, width: MenuBarStyle.nextTrackTextWidth, height: 16)",
    );
  });

  it("uses live updates instead of a manual refresh menu item", () => {
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );

    expect(controllerSource).not.toContain("refreshItem");
    expect(controllerSource).not.toContain('title: "Refresh"');
    expect(controllerSource).not.toContain("onRefresh");
    expect(controllerSource).not.toContain("@objc private func refresh");
    expect(appSource).not.toContain("menu.onRefresh");
  });

  it("aligns footer menu actions with the playback content inset", () => {
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );

    expect(controllerSource).toContain("focusItem.indentationLevel = 0");
    expect(controllerSource).toContain("quitItem.indentationLevel = 0");
    expect(controllerSource).toContain("menu.addItem(focusItem)");
    expect(controllerSource).toContain("menu.addItem(quitItem)");
  });

  it("adds shortcuts and icons to footer menu actions", () => {
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );

    expect(controllerSource).toContain('keyEquivalent: "f"');
    expect(controllerSource).toContain(
      "focusItem.keyEquivalentModifierMask = [.command]",
    );
    expect(controllerSource).toContain(
      'accessibilityDescription: "Open YouTube Music"',
    );
    expect(controllerSource).toContain(
      'menuItemIcon("xmark.circle", accessibilityDescription: "Quit")',
    );
    expect(controllerSource).toContain("focusItem.image =");
    expect(controllerSource).toContain("quitItem.image =");
    expect(controllerSource).toContain("private static func menuItemIcon");
    expect(controllerSource).toContain("image?.isTemplate = true");
  });

  it("lets the default menu background show through the playback view", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      "override var allowsVibrancy: Bool { true }",
    );
    expect(nowPlayingViewSource).not.toContain("NSVisualEffectView");
    expect(nowPlayingViewSource).not.toContain("effectView");
    expect(nowPlayingViewSource).not.toContain(
      "layer?.backgroundColor = NSColor.clear.cgColor",
    );
    expect(nowPlayingViewSource).not.toContain(
      "effectView.frame = bounds.insetBy",
    );
    expect(nowPlayingViewSource).not.toContain(
      "layer?.backgroundColor = MenuBarStyle.background.cgColor",
    );
    expect(nowPlayingViewSource).not.toContain("effectView.layer?.borderWidth");
    expect(nowPlayingViewSource).not.toContain("effectView.layer?.borderColor");
  });

  it("scrolls overflowing title, album, and artist/year text in the menu bar view", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain("MenuBarScrollingTextView");
    expect(sources).toContain("titleTextView");
    expect(sources).toContain("albumTextView");
    expect(sources).toContain("artistYearTextView");
    expect(sources).toContain("formatArtistYearLine");
    expect(sources).toContain("scrollPauseDelay");
    expect(sources).toContain("needsScroll");
    expect(sources).toContain("Timer(timeInterval:");
    expect(sources).toContain("RunLoop.main.add(timer, forMode: .common)");
    expect(sources).toContain("DispatchQueue.main.asyncAfter");
    expect(sources).not.toContain("titleLabel = NSTextField(labelWithString:");
  });

  it("scrolls title, album, and artist/year together from one metadata scroller", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const nowPlayingViewSource = sources.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];
    const scrollingViewSource = sources.match(
      /private final class MenuBarScrollingTextView:[\s\S]+?private final class MenuBarMetadataScroller/,
    )?.[0];
    const metadataScrollerSource = sources.match(
      /private final class MenuBarMetadataScroller[\s\S]+?final class MenuBarControlsView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain(
      "metadataScroller.register(titleTextView)",
    );
    expect(nowPlayingViewSource).toContain(
      "metadataScroller.register(albumTextView)",
    );
    expect(nowPlayingViewSource).toContain(
      "metadataScroller.register(artistYearTextView)",
    );
    expect(scrollingViewSource).toBeDefined();
    expect(scrollingViewSource).toContain("func setScrollProgress");
    expect(scrollingViewSource).not.toContain("Timer(timeInterval:");
    expect(metadataScrollerSource).toBeDefined();
    expect(metadataScrollerSource).toContain("scrollingTextViews");
    expect(metadataScrollerSource).toContain("maximumScrollDistance");
    expect(metadataScrollerSource).toContain("setScrollProgress(progress)");
    expect(metadataScrollerSource).toContain("YTM_MENU_BAR_SCROLL_QA");
    expect(metadataScrollerSource).toContain("metadata scroll advanced");
    expect(metadataScrollerSource).toContain(
      "RunLoop.main.add(timer, forMode: .common)",
    );
  });

  it("keeps scrolling menu bar text anchored during layout", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");

    expect(sources).toContain("private var scrollOffset: CGFloat = 0");
    expect(sources).toContain("setScrollProgress(0)");
    expect(sources).toContain("NSPoint(x: -scrollOffset");
    expect(sources).not.toContain("currentScrollOffset");
    expect(sources).not.toContain("labelFrame(offset:");
    expect(sources).not.toContain("applyLabelFrame(offset:");
    expect(sources).not.toContain("x: label.frame.minX");
  });

  it("draws scrolling menu bar text directly without clip view animation", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const scrollingViewSource = sources.match(
      /private final class MenuBarScrollingTextView:[\s\S]+?final class MenuBarControlsView/,
    )?.[0];

    expect(scrollingViewSource).toBeDefined();
    expect(scrollingViewSource).toContain("override func draw");
    expect(scrollingViewSource).toContain("(text as NSString).draw");
    expect(scrollingViewSource).toContain("setScrollProgress");
    expect(scrollingViewSource).not.toContain("NSClipView");
    expect(scrollingViewSource).not.toContain("NSTextField(labelWithString:");
    expect(scrollingViewSource).not.toContain("clipView.scroll(to:");
    expect(scrollingViewSource).not.toContain("clipView.animator()");
    expect(scrollingViewSource).not.toContain("label.animator()");
    expect(scrollingViewSource).not.toContain("setAffineTransform");
    expect(scrollingViewSource).not.toContain("translationX:");
    expect(scrollingViewSource).not.toContain("reflectScrolledClipView");
  });

  it("loops scrolling menu bar text back to the start instead of snapping", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const scrollingViewSource = sources.match(
      /private final class MenuBarScrollingTextView:[\s\S]+?private final class MenuBarMetadataScroller/,
    )?.[0];
    const metadataScrollerSource = sources.match(
      /private final class MenuBarMetadataScroller[\s\S]+?final class MenuBarControlsView/,
    )?.[0];

    expect(scrollingViewSource).toBeDefined();
    expect(scrollingViewSource).toContain(
      "private static let scrollLoopGap: CGFloat",
    );
    expect(scrollingViewSource).toContain("var scrollDistance: CGFloat");
    expect(scrollingViewSource).toContain("lastTextWidth + Self.scrollLoopGap");
    expect(scrollingViewSource).toContain("drawLoopingCopy");
    expect(scrollingViewSource).toContain("func completeScrollLoop");
    expect(scrollingViewSource).toContain("scrollOffset = scrollDistance");
    expect(scrollingViewSource).toContain(
      "NSPoint(x: -scrollOffset + lastTextWidth + Self.scrollLoopGap",
    );
    expect(metadataScrollerSource).toBeDefined();
    expect(metadataScrollerSource).toContain("maximumScrollDistance");
    expect(metadataScrollerSource).toContain("scrollDistance");
    expect(metadataScrollerSource).toContain("completeScrollLoop()");
    expect(metadataScrollerSource).not.toContain("maximumOverflow");
  });

  it("does not visibly reset scrolling text while paused between loops", () => {
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const metadataScrollerSource = sources.match(
      /private final class MenuBarMetadataScroller[\s\S]+?final class MenuBarControlsView/,
    )?.[0];

    expect(metadataScrollerSource).toBeDefined();
    expect(metadataScrollerSource).toContain("scheduleNextScrollAfterLoop");
    expect(metadataScrollerSource).not.toContain("scheduleResetAfterScroll");
    expect(metadataScrollerSource).not.toContain(
      "self.setScrollProgress(0)\n      self.scheduleScroll",
    );
  });

  it("keeps the menu bar seek bar optimistic until seek state catches up", () => {
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");
    const nowPlayingViewSource = viewSource.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarSeekBarView/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain("pendingSeekTime");
    expect(nowPlayingViewSource).toContain("pendingSeekExpirationDate");
    expect(nowPlayingViewSource).toContain("applyOptimisticSeek");
    expect(nowPlayingViewSource).toContain("displayProgress(for: state)");
    expect(nowPlayingViewSource).toContain(
      "abs(state.progress - pendingSeekTime)",
    );
    expect(nowPlayingViewSource).toContain("pendingSeekToleranceSeconds");
    expect(nowPlayingViewSource).toContain(
      "updateProgressDisplay(progress: displayProgress, duration: state.duration)",
    );
  });

  it("shows a hover tooltip with the target seek timestamp", () => {
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");
    const seekBarSource = viewSource.match(
      /private final class MenuBarSeekBarView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];

    expect(seekBarSource).toBeDefined();
    expect(seekBarSource).toContain("private let seekTooltipLabel");
    expect(seekBarSource).toContain("func setDuration");
    expect(seekBarSource).toContain("override func mouseMoved");
    expect(seekBarSource).toContain("override func mouseExited");
    expect(seekBarSource).toContain("updateSeekTooltip(with: event)");
    expect(seekBarSource).toContain("hideSeekTooltip()");
    expect(seekBarSource).toContain("formatTime(Double(fraction) * duration)");
    expect(seekBarSource).toContain(".mouseMoved");
    expect(seekBarSource).toContain("seekTooltipLabel.isHidden = false");
    expect(seekBarSource).toContain(".enabledDuringMouseDrag");
    expect(seekBarSource).toContain(
      "override var wantsDefaultClipping: Bool { false }",
    );
    expect(seekBarSource).toContain("layer?.masksToBounds = false");
    expect(seekBarSource).toContain("isMouseInsideBounds(event)");
    expect(seekBarSource).toContain("hideSeekTooltip()");
    expect(seekBarSource).not.toContain("toolTip = time");
    expect(seekBarSource).not.toContain("toolTip = nil");
  });

  it("routes menu mouse movement to playback control and seek hover surfaces", () => {
    const viewSource = read("Sources/YTMMenuBarConnector/MenuBarViews.swift");
    const nowPlayingViewSource = viewSource.match(
      /final class MenuBarNowPlayingView:[\s\S]+?private final class MenuBarSeekBarView/,
    )?.[0];
    const seekBarSource = viewSource.match(
      /private final class MenuBarSeekBarView:[\s\S]+?private final class MenuBarScrollingTextView/,
    )?.[0];
    const controlsViewSource = viewSource.match(
      /final class MenuBarControlsView:[\s\S]+?private final class MenuBarArtworkView/,
    )?.[0];
    const iconButtonSource = viewSource.match(
      /private final class MenuBarIconButton:[\s\S]+$/,
    )?.[0];

    expect(nowPlayingViewSource).toBeDefined();
    expect(nowPlayingViewSource).toContain("private var mouseEventMonitor");
    expect(nowPlayingViewSource).toContain("private var hoverPollTimer");
    expect(nowPlayingViewSource).toContain("override func viewDidMoveToWindow");
    expect(nowPlayingViewSource).toContain(
      "window?.acceptsMouseMovedEvents = true",
    );
    expect(nowPlayingViewSource).toContain("NSEvent.addLocalMonitorForEvents");
    expect(nowPlayingViewSource).toContain(".mouseMoved");
    expect(nowPlayingViewSource).toContain("updateHoverSurfaces(with: event)");
    expect(nowPlayingViewSource).toContain("startHoverPolling()");
    expect(nowPlayingViewSource).toContain("stopHoverPolling()");
    expect(nowPlayingViewSource).toContain(
      "window.mouseLocationOutsideOfEventStream",
    );
    expect(nowPlayingViewSource).toContain(
      "RunLoop.main.add(timer, forMode: .eventTracking)",
    );
    expect(nowPlayingViewSource).toContain(
      "updateHoverSurfaces(windowPoint: mousePoint)",
    );
    expect(nowPlayingViewSource).toContain("clearHoverSurfaces()");
    expect(nowPlayingViewSource).toContain(
      "controlsView.updateHover(from: event)",
    );
    expect(nowPlayingViewSource).toContain(
      "seekBarView.updateHover(from: event)",
    );
    expect(nowPlayingViewSource).toContain(
      "controlsView.updateHover(windowPoint: windowPoint)",
    );
    expect(nowPlayingViewSource).toContain(
      "seekBarView.updateHover(windowPoint: windowPoint)",
    );

    expect(seekBarSource).toBeDefined();
    expect(seekBarSource).toContain("func updateHover(from event: NSEvent)");
    expect(seekBarSource).toContain("func updateHover(windowPoint: NSPoint)");
    expect(seekBarSource).toContain("func clearHoverState()");

    expect(controlsViewSource).toBeDefined();
    expect(controlsViewSource).toContain(
      "func updateHover(from event: NSEvent)",
    );
    expect(controlsViewSource).toContain(
      "func updateHover(windowPoint: NSPoint)",
    );
    expect(controlsViewSource).toContain("func clearHoverState()");
    expect(controlsViewSource).toContain("shuffleButton.setHovering");
    expect(controlsViewSource).toContain("repeatButton.setHovering");

    expect(iconButtonSource).toBeDefined();
    expect(iconButtonSource).toContain("func setHovering");
  });

  it("reuses the extension icon for the menu bar status item", () => {
    const manifest = read("Package.swift");
    const sourceFiles = listFiles("Sources/YTMMenuBarConnector");
    const sources = sourceFiles.map(read).join("\n");

    expect(manifest).toContain('.copy("Resources/extension-icon.svg")');
    expect(sourceFiles).toContain(
      "Sources/YTMMenuBarConnector/Resources/extension-icon.svg",
    );
    expect(sources).toContain("MenuBarResources.url(");
    expect(sources).toContain('forResource: "extension-icon"');
    expect(sources).toContain("MenuBarStatusIcon.extensionIcon()");
    expect(sources).not.toContain(
      'systemSymbolName: isPlaying ? "music.note" : "music.note.list"',
    );
  });

  it("uses a monochrome template icon for the macOS status item", () => {
    const manifest = read("Package.swift");
    const sourceFiles = listFiles("Sources/YTMMenuBarConnector");
    const sources = sourceFiles.map(read).join("\n");
    const icon = read(
      "Sources/YTMMenuBarConnector/Resources/extension-icon-monochrome.svg",
    );

    expect(manifest).toContain(
      '.copy("Resources/extension-icon-monochrome.svg")',
    );
    expect(sourceFiles).toContain(
      "Sources/YTMMenuBarConnector/Resources/extension-icon-monochrome.svg",
    );
    expect(sources).toContain("MenuBarResources.url(");
    expect(sources).toContain('forResource: "extension-icon-monochrome"');
    expect(sources).toContain("MenuBarStatusIcon.monochromeIcon()");
    expect(sources).toContain("image.isTemplate = true");
    expect(icon).toContain('fill="#000000"');
    expect(icon).toContain('fill-rule="evenodd"');
    expect(icon).not.toContain("#F03030");
    expect(icon).not.toContain("#33ffff");
  });

  it("uses an outer ring while playback is active in the menu bar status item", () => {
    const manifest = read("Package.swift");
    const sourceFiles = listFiles("Sources/YTMMenuBarConnector");
    const sources = listFiles("Sources/YTMMenuBarConnector")
      .map(read)
      .join("\n");
    const statusIconSource = read(
      "Sources/YTMMenuBarConnector/MenuBarStatusIcon.swift",
    );
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );
    const idleIcon = read(
      "Sources/YTMMenuBarConnector/Resources/extension-icon-monochrome.svg",
    );
    const playingIcon = read(
      "Sources/YTMMenuBarConnector/Resources/extension-icon-monochrome-ring.svg",
    );

    expect(manifest).toContain(
      '.copy("Resources/extension-icon-monochrome-ring.svg")',
    );
    expect(sourceFiles).toContain(
      "Sources/YTMMenuBarConnector/Resources/extension-icon-monochrome-ring.svg",
    );
    expect(sourceFiles).not.toContain(
      "Sources/YTMMenuBarConnector/Resources/extension-icon-monochrome-spokeless.svg",
    );
    expect(statusIconSource).toContain("static func playingIcon");
    expect(statusIconSource).toContain("image.isTemplate = true");
    expect(statusIconSource).toContain(
      'forResource: "extension-icon-monochrome-ring"',
    );
    expect(controllerSource).toContain("private let playingStatusIcon");
    expect(controllerSource).toContain(
      "isPlaying ? playingStatusIcon : statusIcon",
    );
    expect(idleIcon).toContain("<line");
    expect(playingIcon).toContain("<line");
    expect(playingIcon).toContain("<circle");
    expect(statusIconSource).not.toContain("drawPlayingDot");
    expect(sources).not.toContain('"YTM>"');
  });

  it("generates a macOS app icon from the extension icon", () => {
    const plistTemplate = read("release/Info.plist.template");
    const appScript = read("scripts/build-release-app.mjs");

    expect(plistTemplate).toContain("CFBundleIconFile");
    expect(plistTemplate).toContain("YTMMenuBarIcon");
    expect(appScript).toContain('const APP_ICON_NAME = "YTMMenuBarIcon"');
    expect(appScript).toContain("function createAppIcon");
    expect(appScript).toContain(
      "Sources/YTMMenuBarConnector/Resources/extension-icon.svg",
    );
    expect(appScript).toContain("function appIconSvgSource");
    expect(appScript).toContain("APP_ICON_SAFE_AREA_TRANSFORM");
    expect(appScript).toContain("APP_ICON_ACCENT_RING");
    expect(appScript).toContain(
      "Failed to remove app icon accent ring from source SVG.",
    );
    expect(appScript).toContain("Failed to inset app icon artwork.");
    expect(appScript).toContain('import sharp from "sharp"');
    expect(appScript).toContain("iconutil");
    expect(appScript).toContain("YTMMenuBarIcon.icns");
    expect(appScript).toContain("createAppIcon(resourcesDirectory)");
  });

  it("keeps the app isolated from extension internals", () => {
    const sources = listFiles(".")
      .filter((path) => /\.(swift|md|sh)$/.test(path))
      .map(read)
      .join("\n");

    expect(sources).not.toContain("@/");
    expect(sources).not.toContain("src/");
  });

  it("includes a macOS native host installer", () => {
    const script = read("scripts/install-native-hosts.sh");

    expect(script).toContain(NATIVE_MESSAGING_HOST_NAME);
    expect(script).toContain("scripts/uninstall-native-hosts.sh");
    expect(script).toContain("Google/Chrome/NativeMessagingHosts");
    expect(script).toContain("Microsoft Edge/NativeMessagingHosts");
    expect(script).toContain("Mozilla/NativeMessagingHosts");
    expect(script).toContain("allowed_origins");
    expect(script).toContain("allowed_extensions");
    expect(script).toContain("pggblbpjleekkobiinobaeeefnimgljh");
    expect(script).toContain("akkbieodbakphpfdibailajdknnmmoca");
    expect(script).toContain("bilcedjabgiedoamakekncokccabdccp");
    expect(script).toContain("gamefnibdabclmkngggcjghpbhjmajkm");
    expect(script).toContain("YTM_ENHANCER_NATIVE_HOST_PATH");
    expect(script).toContain("YTM_ENHANCER_LOCAL_APP_PATH");
    expect(script).toContain("YTM_MENU_BAR_LOCAL_BUILD=1");
    expect(script).toContain("scripts/build-release-app.mjs");
    expect(script).toContain("$HOME/Applications");
    expect(script).toContain('APP_NAME="YTM Menu Bar"');
    expect(script).toContain("$APP_NAME.app");
    expect(script).toContain("Contents/MacOS/YTMMenuBarConnector");
    expect(script).toContain("lsregister");
    expect(script).toContain("DEFAULT_BINARY_PATH");
    expect(script).not.toContain("swift build -c release");
  });

  it("includes a macOS native host uninstaller", () => {
    const script = read("scripts/uninstall-native-hosts.sh");

    expect(script).toContain(NATIVE_MESSAGING_HOST_NAME);
    expect(script).toContain("Google/Chrome/NativeMessagingHosts");
    expect(script).toContain("Microsoft Edge/NativeMessagingHosts");
    expect(script).toContain("Mozilla/NativeMessagingHosts");
    expect(script).toContain("rm -f");
    expect(script).toContain("YTM_ENHANCER_LOCAL_APP_PATH");
    expect(script).toContain("YTM_ENHANCER_KEEP_LOCAL_APP");
    expect(script).toContain('APP_NAME="YTM Menu Bar"');
    expect(script).toContain("$APP_NAME.app");
    expect(script).toContain("LOCAL_APP_EXECUTABLE");
    expect(script).toContain("is_local_app_process");
    expect(script).toContain('"$LOCAL_APP_EXECUTABLE"*');
    expect(script).toContain("stop_local_app");
    expect(script).toContain("YTMMenuBarConnector");
    expect(script).toContain("kill -KILL");
    expect(script).toContain("lsregister");
    expect(script).toContain('-u "$LOCAL_APP_PATH"');
    expect(script).toContain("touch");
    expect(script).toContain("Local app not found");
    expect(script).not.toContain("/Applications/YTM Menu Bar.app");
    expect(script).toContain("rm -rf");
  });

  it("packages a direct-install uninstaller for macOS users", () => {
    const template = read("release/uninstall-direct.command.template");
    const packageScript = read("scripts/package-release.mjs");
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );

    expect(template).toContain("{{APP_NAME}}");
    expect(template).toContain("{{BUNDLE_IDENTIFIER}}");
    expect(template).toContain("{{NATIVE_HOST_NAME}}");
    expect(template).toContain("/Applications/$APP_NAME.app");
    expect(template).toContain("$APP_NAME Uninstaller.command");
    expect(template).toContain("Disable App in Connected Apps");
    expect(template).toContain("pkgutil --forget");
    expect(template).toContain("$BUNDLE_IDENTIFIER.app");
    expect(template).toContain("$BUNDLE_IDENTIFIER.native-hosts");
    expect(template).toContain("Google/Chrome/NativeMessagingHosts");
    expect(template).toContain("Microsoft Edge/NativeMessagingHosts");
    expect(template).toContain("Mozilla/NativeMessagingHosts");
    expect(template).toContain("YTM_MENU_BAR_UNINSTALL_ASSUME_YES");
    expect(template).toContain("export YTM_MENU_BAR_UNINSTALL_ASSUME_YES=1");

    expect(packageScript).toContain("writeDirectUninstaller");
    expect(packageScript).toContain("uninstall-direct.command.template");
    expect(packageScript).toContain("NATIVE_HOST_NAME");
    expect(packageScript).toContain("chmodSync(outputPath, 0o755)");
    expect(packageScript).toContain('channel === "direct"');
    expect(packageScript).toContain("Uninstaller.command");

    expect(releaseDocs).toContain("YTM Menu Bar Uninstaller.command");
  });

  it("defines release metadata for direct and Homebrew channels", () => {
    const metadataSource = read(
      "Sources/YTMMenuBarConnector/AppMetadata.swift",
    );
    const metadata = readJson<{
      appName: string;
      bundleIdentifier: string;
      version: string;
      buildNumber: string;
      minimumMacOSVersion: string;
      appcastUrl: string;
      nativeHostExecutablePath: string;
      channels: {
        direct: { sparkleEnabled: boolean };
        homebrew: { sparkleEnabled: boolean };
      };
    }>("release/metadata.json");

    expect(metadata.appName).toBe("YTM Menu Bar");
    expect(metadata.bundleIdentifier).toBe(
      "com.gormanity.ytm-enhancer.menu-bar",
    );
    expect(metadata.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(metadata.buildNumber).toMatch(/^\d+$/);
    expect(metadataSource).toContain(`baseVersion = "${metadata.version}"`);
    expect(metadataSource).toContain(
      `baseBuildNumber = "${metadata.buildNumber}"`,
    );
    const [major, minor, patch] = metadata.version
      .split(".")
      .map((part) => Number(part));
    expect(Number(metadata.buildNumber)).toBe(
      major * 1_000_000 + minor * 1_000 + patch,
    );
    expect(metadata.minimumMacOSVersion).toBe("13.0");
    expect(metadata.appcastUrl).toBe(
      "https://gormanity.github.io/ytm-enhancer/menu-bar/appcast.xml",
    );
    expect(metadata.nativeHostExecutablePath).toBe(
      "/Applications/YTM Menu Bar.app/Contents/MacOS/YTMMenuBarConnector",
    );
    expect(metadata.channels.direct.sparkleEnabled).toBe(true);
    expect(metadata.channels.homebrew.sparkleEnabled).toBe(false);
  });

  it("reports timestamped versions for local menu bar builds", () => {
    const metadataSource = read(
      "Sources/YTMMenuBarConnector/AppMetadata.swift",
    );
    const aboutSource = read(
      "Sources/YTMMenuBarConnector/AboutWindowController.swift",
    );
    const connectorSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );

    expect(metadataSource).toContain("static let baseVersion");
    expect(metadataSource).toContain("static let baseBuildNumber");
    expect(metadataSource).toContain("Bundle.main.bundleURL.pathExtension");
    expect(metadataSource).toContain('"app"');
    expect(metadataSource).toContain("YTMMenuBarDisplayVersion");
    expect(metadataSource).toContain("YTMMenuBarIsLocalBuild");
    expect(metadataSource).toContain("if isLocalBuild");
    expect(metadataSource).toContain("CFBundleShortVersionString");
    expect(metadataSource).toContain("CFBundleVersion");
    expect(metadataSource).toContain("bundledBool");
    expect(metadataSource).toContain('"yyyy.MM.dd.HHmm"');
    expect(metadataSource).toContain('"yyyyMMddHHmm"');
    expect(metadataSource).toContain("Bundle.main.executableURL");
    expect(metadataSource).toContain("attributesOfItem");
    expect(metadataSource).toContain("(base v\\(baseVersion))");
    expect(aboutSource).toContain("AppMetadata.versionText");
    expect(connectorSource).toContain(
      "static let connectorVersion = AppMetadata.version",
    );
  });

  it("links to uninstall actions from the About window", () => {
    const metadataSource = read(
      "Sources/YTMMenuBarConnector/AppMetadata.swift",
    );
    const updaterSource = read(
      "Sources/YTMMenuBarConnector/SparkleUpdater.swift",
    );
    const aboutSource = read(
      "Sources/YTMMenuBarConnector/AboutWindowController.swift",
    );

    expect(metadataSource).toContain("directUninstallerPath");
    expect(metadataSource).toContain(
      "/Applications/YTM Menu Bar Uninstaller.command",
    );
    expect(updaterSource).toContain("homebrewUninstallCommand");
    expect(updaterSource).toContain("brew uninstall --cask ytm-menu-bar");
    expect(aboutSource).toContain("makeExtensionSection");
    expect(aboutSource).toContain("makeFooterActions");
    expect(aboutSource).toContain("Browser Extension");
    expect(aboutSource).toContain(
      "Menu bar playback controls for YouTube Music through the YTM Enhancer browser extension.",
    );
    expect(aboutSource).toContain(
      "Install YTM Enhancer and enable Connected Apps",
    );
    expect(aboutSource).toContain("openChromeStore");
    expect(aboutSource).toContain("openEdgeStore");
    expect(aboutSource).toContain("openFirefoxStore");
    expect(aboutSource).toContain(
      "https://chromewebstore.google.com/detail/ytm-enhancer/bilcedjabgiedoamakekncokccabdccp",
    );
    expect(aboutSource).toContain(
      "https://microsoftedge.microsoft.com/addons/detail/ytm-enhancer/gamefnibdabclmkngggcjghpbhjmajkm",
    );
    expect(aboutSource).toContain(
      "https://addons.mozilla.org/en-US/firefox/addon/ytm-enhancer/",
    );
    expect(aboutSource).toContain("Uninstall...");
    expect(aboutSource).toContain("Copy Brew Uninstall");
    expect(aboutSource).toContain("makePanel");
    expect(aboutSource).toContain("makePanelStack");
    expect(aboutSource).toContain("constrainPanelStack");
    expect(aboutSource).toContain("handleUninstallButton");
    expect(aboutSource).toContain("requestUninstall");
    expect(aboutSource).toContain("DistributionChannel.current");
    expect(aboutSource).toContain("openDirectUninstaller");
    expect(aboutSource).toContain("AppMetadata.directUninstallerPath");
    expect(aboutSource).toContain("SparkleUpdater.homebrewUninstallCommand");
    expect(aboutSource).toContain("YTM Menu Bar Cannot Uninstall This Build");
    expect(aboutSource).toContain("directUninstallerMissingMessage");
    expect(aboutSource).toContain("directUninstallFallbackAppPath");
    expect(aboutSource).toContain("writeFallbackDirectUninstaller");
    expect(aboutSource).toContain("fallbackDirectUninstallerScript");
    expect(aboutSource).toContain("directUninstallConfirmationMessage");
    expect(aboutSource).toContain(
      "guard hasPackagedUninstaller || fallbackAppPath != nil",
    );
    expect(aboutSource).toContain(
      "AppMetadata.productionNativeHostManifestPaths",
    );
    expect(aboutSource).toContain(
      "This local build was not installed from a direct package",
    );
    expect(aboutSource).toContain(
      "This install does not include the standalone uninstaller",
    );
    expect(aboutSource).toContain("Uninstall YTM Menu Bar?");
    expect(aboutSource).toContain("hasPackagedUninstaller");
    expect(aboutSource).toContain("runDirectUninstaller(atPath:");
    expect(aboutSource).toContain("/usr/bin/osascript");
    expect(aboutSource).toContain("with administrator privileges");
    expect(aboutSource).toContain("YTM_MENU_BAR_UNINSTALL_ASSUME_YES=1");
    expect(aboutSource).toContain("private var uninstallProcess: Process?");
    expect(aboutSource).toContain("process.terminationHandler");
    expect(aboutSource).toContain("uninstallProcess = nil");
    expect(aboutSource).not.toContain("process.waitUntilExit()");
    expect(aboutSource).toContain("shellQuote");
    expect(aboutSource).toContain("Uninstaller Did Not Complete");
  });

  it("shows the active connector.ready browser source in About", () => {
    const protocolSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const aboutSource = read(
      "Sources/YTMMenuBarConnector/AboutWindowController.swift",
    );
    const mainSource = read("Sources/YTMMenuBarConnector/main.swift");

    expect(protocolSource).toContain("struct ConnectorSource");
    expect(protocolSource).toContain("let source: ConnectorSource?");
    expect(appSource).toContain("onSourceChanged");
    expect(appSource).toContain("message.source");
    expect(appSource).toContain("setSource(nil)");
    expect(aboutSource).toContain("browserSourceLabel");
    expect(aboutSource).toContain("updateBrowserSource");
    expect(aboutSource).toContain("Connected to");
    expect(aboutSource).toContain("Not connected to a browser");
    expect(mainSource).toContain("aboutWindow.updateBrowserSource");
    expect(mainSource).toContain("updateActiveOwner");
  });

  it("clears ready/source state when the extension disables the app", () => {
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");

    expect(appSource).toContain('case "host_disabled", "connector_blocked"');
    expect(appSource).toContain("setSource(nil)");
    expect(appSource).toContain('return "Connected Apps disabled"');
    expect(appSource).toContain('return "Connector disabled"');
  });

  it("can request uninstall through the connector protocol", () => {
    const protocolSource = read(
      "Sources/YTMMenuBarConnector/ConnectorProtocol.swift",
    );
    const appSource = read("Sources/YTMMenuBarConnector/ConnectorApp.swift");
    const mainSource = read("Sources/YTMMenuBarConnector/main.swift");

    expect(protocolSource).toContain("connector.uninstallRequested");
    expect(appSource).toContain(
      "case ConnectorProtocol.uninstallRequestedType:",
    );
    expect(appSource).toContain("onRequestUninstall");
    expect(appSource).toContain("connector uninstall requested");
    expect(mainSource).toContain("connector.onRequestUninstall");
    expect(mainSource).toContain("aboutWindow.requestUninstall()");
  });

  it("scaffolds Sparkle app updates for direct installs", () => {
    const packageManifest = read("Package.swift");
    const updaterSource = read(
      "Sources/YTMMenuBarConnector/SparkleUpdater.swift",
    );
    const mainSource = read("Sources/YTMMenuBarConnector/main.swift");
    const controllerSource = read(
      "Sources/YTMMenuBarConnector/MenuBarController.swift",
    );
    const aboutSource = read(
      "Sources/YTMMenuBarConnector/AboutWindowController.swift",
    );
    const plistTemplate = read("release/Info.plist.template");

    expect(packageManifest).toContain("sparkle-project/Sparkle");
    expect(packageManifest).toContain('.product(name: "Sparkle"');
    expect(updaterSource).toContain("SPUStandardUpdaterController");
    expect(updaterSource).toContain("SPUUpdaterDelegate");
    expect(updaterSource).toContain("DistributionChannel.current");
    expect(updaterSource).toContain("SUPublicEDKey");
    expect(updaterSource).toContain("Data(base64Encoded:");
    expect(updaterSource).toContain("sparkle updater unavailable");
    expect(updaterSource).toContain("Updates Unavailable");
    expect(updaterSource).toContain("checkForUpdateInformation");
    expect(updaterSource).toContain("startBackgroundUpdateCheck");
    expect(updaterSource).toContain("isNoUpdateError");
    expect(updaterSource).toContain(
      "sparkle update probe aborted after finding no update",
    );
    expect(mainSource).toContain("SparkleUpdater");
    expect(mainSource).toContain("SparkleUpdater(logger: logger)");
    expect(mainSource).toContain("AboutWindowController");
    expect(controllerSource).toContain("About YTM Menu Bar");
    expect(controllerSource).toContain("Update Available");
    expect(aboutSource).toContain("Updates are managed by Homebrew");
    expect(aboutSource).toContain("Use Homebrew to update this install.");
    expect(aboutSource).not.toContain("button below copies");
    expect(aboutSource).toContain("enable Connected Apps");
    expect(aboutSource).toContain("github.com/gormanity/ytm-enhancer");
    expect(aboutSource).toContain("Download and Install");
    expect(aboutSource).toContain("Download and install the update");
    expect(aboutSource).toContain("latest available version");
    expect(aboutSource).toContain("NSProgressIndicator");
    expect(aboutSource).toContain("updateProgressIndicator.style = .spinning");
    expect(aboutSource).toContain("updateProgressIndicator.startAnimation");
    expect(aboutSource).toContain("updateProgressIndicator.stopAnimation");
    expect(aboutSource).toContain("updateCheckmarkImageView");
    expect(aboutSource).toContain("checkmark.circle.fill");
    expect(aboutSource).toContain("setUpdateCheckComplete(true)");
    expect(aboutSource).toContain('updateButton.title = "Check Again"');
    expect(aboutSource).not.toContain('updateButton.title = "Checking..."');
    expect(aboutSource).not.toContain("through Sparkle");
    expect(aboutSource).not.toContain("No compatible update");
    expect(aboutSource).toContain("root.bottomAnchor.constraint");
    expect(aboutSource).toContain("panel.addSubview(stack)");
    expect(aboutSource).not.toContain('box.title = "Updates"');
    expect(plistTemplate).toContain("SUFeedURL");
    expect(plistTemplate).toContain("SUPublicEDKey");
    expect(plistTemplate).toContain("YTMMenuBarDisplayVersion");
    expect(plistTemplate).toContain("YTMMenuBarBaseVersion");
    expect(plistTemplate).toContain("LSUIElement");
  });

  it("requires Sparkle public keys for direct packages", () => {
    const buildScript = read("scripts/build-release-app.mjs");
    const packageScript = read("scripts/package-release.mjs");

    expect(buildScript).toContain("validateSparklePublicEdKey");
    expect(buildScript).toContain("requireSparklePublicKey");
    expect(buildScript).toContain("SPARKLE_PUBLIC_ED_KEY is required");
    expect(buildScript).toContain("SPARKLE_PUBLIC_ED_KEY must be");
    expect(packageScript).toContain(
      'requireSparklePublicKey: channel === "direct"',
    );
  });

  it("generates a menu bar install landing page for GitHub Pages", () => {
    const sourceFiles = listFiles(".");
    const appcastScript = read("scripts/generate-appcast.mjs");
    const screenshot = readFileSync(
      resolve(appRoot, "release/menu-bar-screenshot.png"),
    );
    const windowsTrayScreenshot = readFileSync(
      resolve(
        process.cwd(),
        "apps/windows-tray/release/windows-tray-screenshot.png",
      ),
    );
    const popupSource = readFileSync(
      resolve(process.cwd(), "src/core/connectors/popup.ts"),
      "utf-8",
    );
    const settingsSource = readFileSync(
      resolve(process.cwd(), "src/core/connectors/settings.ts"),
      "utf-8",
    );
    const popupTemplate = readFileSync(
      resolve(process.cwd(), "src/core/connectors/popup.html"),
      "utf-8",
    );
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );
    const connectorDocs = readFileSync(
      resolve(process.cwd(), "docs/connectors.md"),
      "utf-8",
    );
    const packageJson = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf-8"),
    ) as { scripts: Record<string, string> };

    expect(sourceFiles).toContain("release/menu-bar-screenshot.png");
    expect([...screenshot.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect([...windowsTrayScreenshot.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect(appcastScript).toContain("function writeInstallPage");
    expect(appcastScript).toContain("function writeSitePages");
    expect(appcastScript).toContain("function writeReleaseIndex");
    expect(appcastScript).toContain("export function generateLandingPages");
    expect(appcastScript).toContain("--site-only");
    expect(appcastScript).toContain('"index.html"');
    expect(appcastScript).toContain('"connected-apps/index.html"');
    expect(appcastScript).toContain('"windows-tray/install.html"');
    expect(appcastScript).toContain('"cli/index.html"');
    expect(appcastScript).toContain('"install.html"');
    expect(appcastScript).toContain('"releases.json"');
    expect(appcastScript).toContain('".nojekyll"');
    expect(appcastScript).toContain("extension-icon.svg");
    expect(appcastScript).toContain('const faviconFileName = "favicon.svg"');
    expect(appcastScript).toContain('rel="icon"');
    expect(appcastScript).toContain('type="image/svg+xml"');
    expect(appcastScript).toContain(
      "writeFileSync(resolve(dirname(installPath), faviconFileName), iconSvg)",
    );
    expect(appcastScript).toContain("menu-bar-screenshot.png");
    expect(appcastScript).toContain("windows-tray-screenshot.png");
    expect(appcastScript).toContain("cli-demo.webm");
    expect(appcastScript).toContain("cli-demo-poster.png");
    expect(appcastScript).toContain("playback-controls.png");
    expect(appcastScript).toContain("mini-player.png");
    expect(appcastScript).toContain("Connected Apps Beta");
    expect(appcastScript).toContain("YTM Tray");
    expect(appcastScript).toContain("YTM Enhancer CLI");
    expect(appcastScript).toContain("Install for macOS/Linux");
    expect(appcastScript).toContain('poster="../assets/cli-demo-poster.png"');
    expect(appcastScript).toContain('src="../assets/cli-demo.webm"');
    expect(appcastScript).not.toContain("Read CLI README");
    expect(appcastScript).toContain("Browser Support");
    expect(appcastScript).toMatch(
      /Chrome, Chromium, Microsoft Edge, and\s+Firefox on macOS/,
    );
    expect(appcastScript).toContain(
      "YTM Tray currently supports Chrome, Microsoft Edge, and Firefox.",
    );
    expect(appcastScript).toContain(
      "The tray app, native host, and installer are signed through\n              Microsoft Artifact Signing.",
    );
    expect(appcastScript).toContain(
      "https://github.com/gormanity/ytm-enhancer/blob/main/docs/code-signing-policy.md",
    );
    expect(appcastScript).toContain(
      "All three apps communicate locally with the extension.",
    );
    expect(appcastScript).not.toContain("button automation");
    expect(appcastScript).toContain("copyFileSync");
    expect(appcastScript).toContain("screenshot-frame");
    expect(appcastScript).toContain("Download for macOS");
    expect(appcastScript).toContain("Uninstall instructions");
    expect(appcastScript).toContain(".panel:target");
    expect(appcastScript).toContain('class="panel" id="uninstall"');
    expect(appcastScript).toContain(
      "brew install --cask gormanity/tap/ytm-menu-bar",
    );
    expect(appcastScript).toContain("Direct installs update from the app");
    expect(appcastScript).toContain(
      "Direct package installs include an uninstaller",
    );
    expect(appcastScript).toContain(
      "/Applications/YTM Menu Bar Uninstaller.command",
    );
    expect(appcastScript).toContain("brew uninstall --cask ytm-menu-bar");
    expect(appcastScript).toContain("signed with Developer ID");
    expect(appcastScript).toContain("notarized by Apple");
    expect(appcastScript).toContain(
      "does not read YouTube Music pages directly",
    );
    expect(appcastScript).not.toContain("through Sparkle");
    expect(settingsSource).toContain(
      "https://gormanity.github.io/ytm-enhancer/menu-bar/install.html",
    );
    expect(settingsSource).toContain("MENU_BAR_UNINSTALL_URL");
    expect(settingsSource).toContain("#uninstall");
    expect(popupSource).toContain("firstPartyApp.installUrl");
    expect(popupTemplate).not.toContain(
      "Direct installs update from the app. Homebrew installs update with Homebrew.",
    );
    expect(popupTemplate).not.toContain(
      "brew install --cask gormanity/tap/ytm-menu-bar",
    );
    expect(releaseDocs).toContain("menu-bar/install.html");
    expect(releaseDocs).toContain("connected-apps/index.html");
    expect(releaseDocs).toContain("windows-tray/install.html");
    expect(releaseDocs).toContain("cli/index.html");
    expect(releaseDocs).toContain("releases.json");
    expect(connectorDocs).toContain("## Browser Support");
    expect(connectorDocs).toContain("YTM Menu Bar");
    expect(connectorDocs).toContain("YTM Enhancer CLI");
    expect(connectorDocs).toContain("YTM Tray");
    expect(packageJson.scripts["site:build"]).toBe(
      "node apps/menu-bar/scripts/generate-appcast.mjs --site-only",
    );
  });

  it("writes a component-aware release index for GitHub Pages", async () => {
    const { generateAppcast } = (await import(
      pathToFileURL(resolve(appRoot, "scripts/generate-appcast.mjs")).href
    )) as {
      generateAppcast: (options: {
        archivePath: string;
        edSignature: string;
        outputPath: string;
      }) => string;
    };
    const packageJson = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf-8"),
    ) as { version: string };
    const menuBarMetadata = readJson<{ version: string }>(
      "release/metadata.json",
    );
    const windowsTrayMetadata = JSON.parse(
      readFileSync(
        resolve(process.cwd(), "apps/windows-tray/release/metadata.json"),
        "utf-8",
      ),
    ) as { version: string };
    const menuBarVersion =
      process.env.YTM_MENU_BAR_VERSION ?? menuBarMetadata.version;
    const menuBarTag = `menu-bar-v${menuBarVersion}`;
    const windowsTrayVersion =
      process.env.YTM_WINDOWS_TRAY_VERSION ?? windowsTrayMetadata.version;
    const windowsTrayTag = `windows-tray-v${windowsTrayVersion}`;
    const cliReleaseAvailable = ["1", "true", "yes"].includes(
      process.env.YTM_CLI_RELEASE_AVAILABLE?.trim().toLowerCase() ?? "",
    );
    const outputRoot = mkdtempSync(join(tmpdir(), "ytm-release-index-"));
    const archivePath = resolve(
      outputRoot,
      `YTM-Menu-Bar-${menuBarVersion}.pkg`,
    );
    const outputPath = resolve(outputRoot, "site/menu-bar/appcast.xml");

    writeFileSync(archivePath, "release archive");
    generateAppcast({
      archivePath,
      edSignature: "test-signature",
      outputPath,
    });
    const appcast = readFileSync(outputPath, "utf-8");

    const releaseIndex = JSON.parse(
      readFileSync(resolve(outputRoot, "site/releases.json"), "utf-8"),
    ) as {
      schemaVersion: number;
      products: {
        extension: {
          latestVersion: string;
          tag: string;
          releaseUrl: string;
          installPage: string;
          stores: Record<string, string>;
        };
        connectedApps: {
          installPage: string;
          status: string;
          products: string[];
        };
        menuBar: {
          latestVersion: string;
          tag: string;
          installPage: string;
          appcast: string;
          channels: {
            direct: { packageUrl: string; updateFeed: string };
            homebrew: { installCommand: string; updateCommand: string };
          };
        };
        windowsTray: {
          latestVersion: string;
          tag: string;
          releaseUrl: string;
          installPage: string;
          minimumWindowsVersion: string;
          channels: {
            direct: {
              asset: string;
              packageUrl: string;
              runtimes: string[];
            };
          };
        };
        cli: {
          protocolVersion: string;
          installPage: string;
          distribution: string;
        };
      };
    };
    const siteHome = readFileSync(
      resolve(outputRoot, "site/index.html"),
      "utf-8",
    );
    const connectedAppsPage = readFileSync(
      resolve(outputRoot, "site/connected-apps/index.html"),
      "utf-8",
    );
    const windowsTrayPage = readFileSync(
      resolve(outputRoot, "site/windows-tray/install.html"),
      "utf-8",
    );
    const cliPage = readFileSync(
      resolve(outputRoot, "site/cli/index.html"),
      "utf-8",
    );
    const copiedWindowsTrayScreenshot = readFileSync(
      resolve(outputRoot, "site/assets/windows-tray-screenshot.png"),
    );
    const windowsTrayScreenshotUrl =
      "../assets/windows-tray-screenshot.png?v=" +
      sha256Prefix(copiedWindowsTrayScreenshot);
    const copiedCliDemoVideo = readFileSync(
      resolve(outputRoot, "site/assets/cli-demo.webm"),
    );
    const copiedCliDemoPoster = readFileSync(
      resolve(outputRoot, "site/assets/cli-demo-poster.png"),
    );

    expect(releaseIndex.schemaVersion).toBe(1);
    expect(releaseIndex.products.extension.latestVersion).toBe(
      packageJson.version,
    );
    expect(releaseIndex.products.extension.tag).toBe(`v${packageJson.version}`);
    expect(releaseIndex.products.extension.releaseUrl).toContain(
      `/releases/tag/v${packageJson.version}`,
    );
    expect(releaseIndex.products.extension.installPage).toBe(
      "https://gormanity.github.io/ytm-enhancer/",
    );
    expect(releaseIndex.products.extension.stores.chrome).toContain(
      "chromewebstore.google.com",
    );
    expect(releaseIndex.products.connectedApps.installPage).toBe(
      "https://gormanity.github.io/ytm-enhancer/connected-apps/",
    );
    expect(releaseIndex.products.connectedApps.status).toBe("beta");
    expect(releaseIndex.products.connectedApps.products).toEqual([
      "menu-bar",
      "windows-tray",
      "cli",
    ]);
    expect(releaseIndex.products.menuBar.latestVersion).toBe(menuBarVersion);
    expect(releaseIndex.products.menuBar.tag).toBe(menuBarTag);
    expect(releaseIndex.products.menuBar.installPage).toBe(
      "https://gormanity.github.io/ytm-enhancer/menu-bar/install.html",
    );
    expect(releaseIndex.products.menuBar.appcast).toBe(
      "https://gormanity.github.io/ytm-enhancer/menu-bar/appcast.xml",
    );
    expect(releaseIndex.products.menuBar.channels.direct.packageUrl).toContain(
      `/releases/download/${menuBarTag}/YTM-Menu-Bar-${menuBarVersion}.pkg`,
    );
    expect(releaseIndex.products.menuBar.channels.direct.updateFeed).toBe(
      releaseIndex.products.menuBar.appcast,
    );
    expect(appcast).toContain(
      `/releases/download/${menuBarTag}/YTM-Menu-Bar-${menuBarVersion}.pkg`,
    );
    expect(appcast).toContain('type="application/octet-stream"');
    expect(releaseIndex.products.menuBar.channels.homebrew.installCommand).toBe(
      "brew install --cask gormanity/tap/ytm-menu-bar",
    );
    expect(releaseIndex.products.menuBar.channels.homebrew.updateCommand).toBe(
      "brew update && brew upgrade --cask ytm-menu-bar",
    );
    expect(releaseIndex.products.windowsTray.latestVersion).toBe(
      windowsTrayVersion,
    );
    expect(releaseIndex.products.windowsTray.tag).toBe(windowsTrayTag);
    expect(releaseIndex.products.windowsTray.installPage).toBe(
      "https://gormanity.github.io/ytm-enhancer/windows-tray/install.html",
    );
    expect(releaseIndex.products.windowsTray.minimumWindowsVersion).toBe(
      "Windows 11",
    );
    expect(releaseIndex.products.windowsTray.channels.direct.asset).toBe(
      `YTM-Tray-${windowsTrayVersion}-Setup.exe`,
    );
    expect(
      releaseIndex.products.windowsTray.channels.direct.packageUrl,
    ).toContain(
      `/releases/download/${windowsTrayTag}/YTM-Tray-${windowsTrayVersion}-Setup.exe`,
    );
    expect(releaseIndex.products.windowsTray.channels.direct.runtimes).toEqual([
      "win-x64",
      "win-arm64",
    ]);
    expect(releaseIndex.products.cli.protocolVersion).toBe("1.0.0");
    expect(releaseIndex.products.cli.installPage).toBe(
      "https://gormanity.github.io/ytm-enhancer/cli/",
    );
    expect(releaseIndex.products.cli.distribution).toBe(
      cliReleaseAvailable ? "github-release-assets" : "source",
    );
    expect(siteHome).toContain("YTM Enhancer");
    expect(siteHome).toContain("Connected Apps (Beta)");
    expect(siteHome).toContain("assets/playback-controls.png");
    expect(siteHome).toContain('id="install"');
    expect(siteHome).toContain('href="#install">Choose your browser</a>');
    expect(siteHome).not.toMatch(
      /href="[^"]*chromewebstore[^"]*">Install extension<\/a>/,
    );
    expect(siteHome).toContain(
      'href="https://github.com/gormanity/ytm-enhancer/blob/main/PRIVACY.md">Privacy</a>',
    );
    expect(siteHome).toContain(
      'href="https://github.com/gormanity/ytm-enhancer/issues">Support</a>',
    );
    expect(siteHome).toContain(
      'href="https://github.com/gormanity/ytm-enhancer">Source</a>',
    );
    expect(siteHome.replace(/\s+/g, " ")).toContain(
      "YTM Enhancer keeps YouTube Music in your browser while optional Connected Apps add controls around it.",
    );
    expect(siteHome.replace(/\s+/g, " ")).toContain(
      "Connected Apps communicate locally with the extension only after you enable them.",
    );
    expect(siteHome).not.toContain("owns page access");
    expect(connectedAppsPage).toContain("Connected Apps Beta");
    expect(connectedAppsPage).toContain("../assets/menu-bar-screenshot.png");
    expect(connectedAppsPage).toContain(windowsTrayScreenshotUrl);
    expect(connectedAppsPage).toContain("Browser Support");
    expect(connectedAppsPage).toContain(
      cliReleaseAvailable
        ? ">Download for macOS or Linux</a>"
        : ">View CLI setup</a>",
    );
    expect(connectedAppsPage).not.toContain(
      cliReleaseAvailable
        ? ">View CLI setup</a>"
        : ">Download for macOS or Linux</a>",
    );
    expect(connectedAppsPage).toContain(
      "YTM Tray currently supports Chrome, Microsoft Edge, and Firefox.",
    );
    expect(windowsTrayPage).toContain("YTM Tray");
    expect(windowsTrayPage).toContain(windowsTrayScreenshotUrl);
    expect(windowsTrayPage).toMatch(
      /Browser support: Chrome, Microsoft Edge, and Firefox/,
    );
    expect(windowsTrayPage).toContain(
      `href="${releaseIndex.products.windowsTray.channels.direct.packageUrl}">Download for Windows</a>`,
    );
    expect(windowsTrayPage).not.toContain("releases?q=");
    expect(windowsTrayPage).toContain(
      "The installer selects the native x64 or ARM64 build and opens YTM Tray automatically.",
    );
    expect(windowsTrayPage).not.toContain(
      "Download and extract the release zip",
    );
    expect(windowsTrayPage).not.toContain("for your Windows runtime");
    expect(windowsTrayPage).toContain("Windows Settings > Apps");
    expect(windowsTrayPage).toContain("YTMTray.Setup.exe");
    expect(windowsTrayPage).not.toContain("Uninstall YTM Tray.cmd");
    expect(windowsTrayPage).toContain("Start Menu > YTM Enhancer");
    expect(windowsTrayPage).toContain(
      "The tray app, native host, and installer are signed through\n              Microsoft Artifact Signing.",
    );
    expect(windowsTrayPage).toContain(
      "https://github.com/gormanity/ytm-enhancer/blob/main/docs/code-signing-policy.md",
    );
    expect(cliPage).toContain("YTM Enhancer CLI");
    expect(cliPage).toContain("Install for macOS/Linux");
    expect(cliPage).toContain("../assets/cli-demo.webm");
    expect(cliPage).toContain("../assets/cli-demo-poster.png");
    expect(cliPage).not.toContain("Read CLI README");
    expect(cliPage).toContain("Chrome, Chromium, Microsoft Edge, Brave, and");
    expect(cliPage).not.toContain("Automated connector smoke");
    if (cliReleaseAvailable) {
      expect(cliPage).not.toContain(
        "The first signed public packages are being prepared.",
      );
      const page = new DOMParser().parseFromString(cliPage, "text/html");
      const tabs = [...page.querySelectorAll('[role="tablist"] [role="tab"]')];
      expect(tabs.map((tab) => tab.textContent)).toEqual([
        "Homebrew",
        "mise",
        "Manual",
      ]);
      expect(page.querySelectorAll('[role="tabpanel"]')).toHaveLength(3);
      tabs.forEach((tab, index) => {
        const id = "install-" + tab.textContent?.toLowerCase();
        expect(tab.id).toBe(id);
        expect(tab.getAttribute("aria-selected")).toBe(String(index === 0));
        expect(tab.getAttribute("aria-controls")).toBe(id + "-panel");
        expect(
          page.getElementById(id + "-panel")?.getAttribute("aria-labelledby"),
        ).toBe(id);
      });
      expect(cliPage).toContain("brew install gormanity/tap/ytme\nytme setup");
      expect(cliPage).toContain("Packslip");
      expect(cliPage).toContain(
        "mise use -g packslip:github.com/gormanity/ytm-enhancer/cli@latest\nytme setup",
      );
      expect(cliPage).toContain("Copy commands");
      expect(cliPage).toContain("../#install");
      expect(cliPage).toContain(
        "Homebrew updates the browser host automatically",
      );
      expect(cliPage).toContain("After upgrading with mise");
      expect(cliPage.match(/>Copy commands<\/button>/g)).toHaveLength(4);
      expect(cliPage).toContain("Download SHA256SUMS");
    } else {
      expect(cliPage).toContain(
        "The first signed public packages are being prepared.",
      );
      expect(cliPage).not.toContain('<div role="tablist"');
      expect(cliPage).not.toContain("Download SHA256SUMS");
    }
    expect([...copiedWindowsTrayScreenshot.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    expect([...copiedCliDemoVideo.subarray(0, 4)]).toEqual([
      0x1a, 0x45, 0xdf, 0xa3,
    ]);
    expect([...copiedCliDemoPoster.subarray(0, 8)]).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
  });

  it("generates product pages without rewriting release-owned feed files", async () => {
    const { generateLandingPages } = (await import(
      pathToFileURL(resolve(appRoot, "scripts/generate-appcast.mjs")).href
    )) as {
      generateLandingPages: (options: {
        outputPath: string;
        releaseBaseUrl: string;
      }) => string;
    };
    const menuBarMetadata = readJson<{ version: string }>(
      "release/metadata.json",
    );
    const menuBarVersion =
      process.env.YTM_MENU_BAR_VERSION ?? menuBarMetadata.version;
    const outputRoot = mkdtempSync(join(tmpdir(), "ytm-product-pages-"));
    const outputPath = resolve(outputRoot, "site/menu-bar/appcast.xml");
    const releaseNotesPath = resolve(
      outputRoot,
      "site/menu-bar/release-notes",
      `${menuBarVersion}.html`,
    );
    const existingAppcast = "<rss>existing appcast</rss>\n";
    const existingReleaseNotes = "<p>existing release notes</p>\n";

    mkdirSync(resolve(outputRoot, "site/menu-bar/release-notes"), {
      recursive: true,
    });
    writeFileSync(outputPath, existingAppcast);
    writeFileSync(releaseNotesPath, existingReleaseNotes);

    const siteRoot = generateLandingPages({
      outputPath,
      releaseBaseUrl: "https://example.test/releases/download",
    });

    expect(siteRoot).toBe(resolve(outputRoot, "site"));
    expect(readFileSync(outputPath, "utf-8")).toBe(existingAppcast);
    expect(readFileSync(releaseNotesPath, "utf-8")).toBe(existingReleaseNotes);
    expect(
      readFileSync(resolve(outputRoot, "site/index.html"), "utf-8"),
    ).toContain("YTM Enhancer");
    expect(readFileSync(resolve(outputRoot, "site/.nojekyll"), "utf-8")).toBe(
      "",
    );
    expect(
      readFileSync(
        resolve(outputRoot, "site/google8052aa7f9d2859e7.html"),
        "utf-8",
      ),
    ).toBe("google-site-verification: google8052aa7f9d2859e7.html");
    expect(
      readFileSync(resolve(outputRoot, "site/releases.json"), "utf-8"),
    ).toContain('"connectedApps"');
  });

  it("can pin product pages to the published Windows tray release", async () => {
    const { generateLandingPages } = (await import(
      pathToFileURL(resolve(appRoot, "scripts/generate-appcast.mjs")).href
    )) as {
      generateLandingPages: (options: {
        outputPath: string;
        releaseBaseUrl: string;
      }) => string;
    };
    const outputRoot = mkdtempSync(join(tmpdir(), "ytm-published-tray-"));
    const outputPath = resolve(outputRoot, "site/menu-bar/appcast.xml");
    const previousVersion = process.env.YTM_WINDOWS_TRAY_VERSION;
    const previousBuildNumber = process.env.YTM_WINDOWS_TRAY_BUILD_NUMBER;
    const previousInstallerUrl = process.env.YTM_WINDOWS_TRAY_INSTALLER_URL;
    const previousInstallerAvailable =
      process.env.YTM_WINDOWS_TRAY_INSTALLER_AVAILABLE;

    process.env.YTM_WINDOWS_TRAY_VERSION = "9.8.7";
    process.env.YTM_WINDOWS_TRAY_BUILD_NUMBER = "9008007";
    process.env.YTM_WINDOWS_TRAY_INSTALLER_URL =
      "https://downloads.example.test/YTM-Tray-9.8.7-Setup.exe";
    process.env.YTM_WINDOWS_TRAY_INSTALLER_AVAILABLE = "true";

    try {
      generateLandingPages({
        outputPath,
        releaseBaseUrl: "https://example.test/releases/download",
      });

      const releaseIndex = JSON.parse(
        readFileSync(resolve(outputRoot, "site/releases.json"), "utf-8"),
      ) as {
        products: {
          windowsTray: {
            latestVersion: string;
            buildNumber: string;
            tag: string;
            installerAvailable: boolean;
            channels: {
              direct: {
                packageUrl: string;
              };
            };
          };
        };
      };
      const windowsTrayPage = readFileSync(
        resolve(outputRoot, "site/windows-tray/install.html"),
        "utf-8",
      );

      expect(releaseIndex.products.windowsTray.latestVersion).toBe("9.8.7");
      expect(releaseIndex.products.windowsTray.buildNumber).toBe("9008007");
      expect(releaseIndex.products.windowsTray.tag).toBe("windows-tray-v9.8.7");
      expect(releaseIndex.products.windowsTray.installerAvailable).toBe(true);
      expect(releaseIndex.products.windowsTray.channels.direct.packageUrl).toBe(
        "https://downloads.example.test/YTM-Tray-9.8.7-Setup.exe",
      );
      expect(windowsTrayPage).toContain("Latest version: 9.8.7");
      expect(windowsTrayPage).toContain(
        'href="https://downloads.example.test/YTM-Tray-9.8.7-Setup.exe"',
      );
    } finally {
      if (previousVersion === undefined) {
        delete process.env.YTM_WINDOWS_TRAY_VERSION;
      } else {
        process.env.YTM_WINDOWS_TRAY_VERSION = previousVersion;
      }
      if (previousBuildNumber === undefined) {
        delete process.env.YTM_WINDOWS_TRAY_BUILD_NUMBER;
      } else {
        process.env.YTM_WINDOWS_TRAY_BUILD_NUMBER = previousBuildNumber;
      }
      if (previousInstallerUrl === undefined) {
        delete process.env.YTM_WINDOWS_TRAY_INSTALLER_URL;
      } else {
        process.env.YTM_WINDOWS_TRAY_INSTALLER_URL = previousInstallerUrl;
      }
      if (previousInstallerAvailable === undefined) {
        delete process.env.YTM_WINDOWS_TRAY_INSTALLER_AVAILABLE;
      } else {
        process.env.YTM_WINDOWS_TRAY_INSTALLER_AVAILABLE =
          previousInstallerAvailable;
      }
    }
  });

  it("labels a release-page fallback without advertising a direct installer", async () => {
    const { generateLandingPages } = (await import(
      pathToFileURL(resolve(appRoot, "scripts/generate-appcast.mjs")).href
    )) as {
      generateLandingPages: (options: {
        outputPath: string;
        releaseBaseUrl: string;
      }) => string;
    };
    const outputRoot = mkdtempSync(join(tmpdir(), "ytm-tray-fallback-"));
    const outputPath = resolve(outputRoot, "site/menu-bar/appcast.xml");
    const environmentNames = [
      "YTM_WINDOWS_TRAY_VERSION",
      "YTM_WINDOWS_TRAY_BUILD_NUMBER",
      "YTM_WINDOWS_TRAY_INSTALLER_URL",
      "YTM_WINDOWS_TRAY_INSTALLER_AVAILABLE",
    ] as const;
    const previousEnvironment = Object.fromEntries(
      environmentNames.map((name) => [name, process.env[name]]),
    );

    process.env.YTM_WINDOWS_TRAY_VERSION = "9.8.7";
    process.env.YTM_WINDOWS_TRAY_BUILD_NUMBER = "9008007";
    process.env.YTM_WINDOWS_TRAY_INSTALLER_URL =
      "https://github.com/example/ytm-enhancer/releases/tag/windows-tray-v9.8.7";
    process.env.YTM_WINDOWS_TRAY_INSTALLER_AVAILABLE = "false";

    try {
      generateLandingPages({
        outputPath,
        releaseBaseUrl: "https://example.test/releases/download",
      });

      const releaseIndex = JSON.parse(
        readFileSync(resolve(outputRoot, "site/releases.json"), "utf-8"),
      ) as {
        products: {
          windowsTray: {
            installerAvailable: boolean;
            channels: {
              direct?: {
                asset: string;
                packageUrl: string;
              };
            };
          };
        };
      };
      const windowsTrayPage = readFileSync(
        resolve(outputRoot, "site/windows-tray/install.html"),
        "utf-8",
      );

      expect(releaseIndex.products.windowsTray.installerAvailable).toBe(false);
      expect(releaseIndex.products.windowsTray.channels.direct).toBeUndefined();
      expect(windowsTrayPage).toContain(
        'href="https://github.com/example/ytm-enhancer/releases/tag/windows-tray-v9.8.7"',
      );
      expect(windowsTrayPage).toContain("View current Windows release");
      expect(windowsTrayPage).toContain(
        "The unified installer is not yet available in this published release.",
      );
      expect(windowsTrayPage).not.toContain(
        "The installer selects the native x64 or ARM64 build and opens YTM Tray automatically.",
      );
    } finally {
      for (const name of environmentNames) {
        const previousValue = previousEnvironment[name];
        if (previousValue === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = previousValue;
        }
      }
    }
  });

  it("generates production native host manifests for app bundle installs", () => {
    const generator = read("scripts/generate-native-host-manifests.mjs");

    expect(generator).toContain(NATIVE_MESSAGING_HOST_NAME);
    expect(generator).toContain(
      "/Applications/YTM Menu Bar.app/Contents/MacOS/YTMMenuBarConnector",
    );
    expect(generator).toContain("pggblbpjleekkobiinobaeeefnimgljh");
    expect(generator).toContain("bilcedjabgiedoamakekncokccabdccp");
    expect(generator).toContain("gamefnibdabclmkngggcjghpbhjmajkm");
    expect(generator).toContain("ytm-enhancer@gormanity");
    expect(generator).not.toContain("akkbieodbakphpfdibailajdknnmmoca");
    expect(generator).toContain("Microsoft Edge/NativeMessagingHosts");
  });

  it("defines release scripts for app, package, appcast, and Homebrew cask", () => {
    const sourceFiles = listFiles(".");

    expect(sourceFiles).toContain("scripts/release-metadata.mjs");
    expect(sourceFiles).toContain("scripts/build-release-app.mjs");
    expect(sourceFiles).toContain("scripts/package-release.mjs");
    expect(sourceFiles).toContain("scripts/notarize-release-artifact.mjs");
    expect(sourceFiles).toContain("scripts/generate-appcast.mjs");
    expect(sourceFiles).toContain("scripts/generate-homebrew-cask.mjs");
    expect(sourceFiles).toContain("scripts/prepare-sparkle-update-test.mjs");
    expect(sourceFiles).toContain("scripts/prepare-homebrew-update-test.mjs");

    const appScript = read("scripts/build-release-app.mjs");
    const packageScript = read("scripts/package-release.mjs");
    const appcastScript = read("scripts/generate-appcast.mjs");
    const packageJson = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf-8"),
    ) as { scripts: Record<string, string> };

    expect(appScript).toContain("direct");
    expect(appScript).toContain("homebrew");
    expect(appScript).toContain("Info.plist.template");
    expect(appScript).toContain("BASE_VERSION: metadata.baseVersion");
    expect(appScript).toContain("DISPLAY_VERSION: metadata.displayVersion");
    expect(appScript).toContain(
      'IS_LOCAL_BUILD: metadata.isLocalBuild ? "true" : "false"',
    );
    expect(appScript).toContain("Sparkle.framework");
    expect(appScript).toContain("verbatimSymlinks: true");
    expect(appScript).toContain(
      "copyResourceBundles(releaseDirectory, resourcesDirectory)",
    );
    expect(appScript).toContain("install_name_tool");
    expect(appScript).toContain("@executable_path/../Frameworks");
    expect(appScript).toContain("otool");
    expect(appScript).toContain('SPARKLE_AUTOMATIC_CHECKS: "false"');
    expect(appScript).toContain('SPARKLE_ALLOWS_AUTOMATIC_UPDATES: "false"');
    expect(appScript).toContain(
      "Release executable is missing framework rpath",
    );
    expect(appScript).toContain("hasFlag");
    expect(appScript).toContain("require-sparkle-public-key");
    expect(appScript).toContain('process.env.DEVELOPER_ID_APPLICATION ?? "-"');
    expect(appScript).toContain('identity === "-"');
    expect(packageScript).toContain("pkgbuild");
    expect(packageScript).toContain("productbuild");
    expect(packageScript).toContain("prebuiltAppDirectory");
    expect(packageScript).toContain('argValue("app"');
    expect(packageScript).toContain("verbatimSymlinks: true");
    expect(packageScript).toContain("verifyRelativeSymlinks");
    expect(packageScript).toContain("Package payload symlink must be relative");
    expect(packageScript).toContain("writeAppComponentPlist");
    expect(packageScript).toContain("BundleIsRelocatable");
    expect(packageScript).toContain("BundleIsVersionChecked");
    expect(packageScript).toContain("RootRelativeBundlePath");
    expect(packageScript).toContain('"--install-location"');
    expect(packageScript).toContain('"--component-plist"');
    expect(appcastScript).toContain("sparkle:edSignature");
    expect(appcastScript).toContain("menu-bar/appcast.xml");
    expect(appcastScript).toContain("writeDefaultReleaseNotes");
    expect(appcastScript).toContain("writeReleaseIndex");
    expect(appcastScript).toContain("release-notes/${metadata.version}.html");
    expect(packageJson.scripts["menu-bar:build:app"]).toBe(
      "YTM_MENU_BAR_LOCAL_BUILD=${YTM_MENU_BAR_LOCAL_BUILD:-1} node apps/menu-bar/scripts/build-release-app.mjs",
    );
    expect(packageJson.scripts["menu-bar:package:direct"]).toBe(
      "YTM_MENU_BAR_LOCAL_BUILD=${YTM_MENU_BAR_LOCAL_BUILD:-1} node apps/menu-bar/scripts/package-release.mjs --channel=direct",
    );
    expect(packageJson.scripts["menu-bar:package:homebrew"]).toBe(
      "YTM_MENU_BAR_LOCAL_BUILD=${YTM_MENU_BAR_LOCAL_BUILD:-1} node apps/menu-bar/scripts/package-release.mjs --channel=homebrew",
    );
    expect(packageJson.scripts["menu-bar:update-test:homebrew"]).toBe(
      "node apps/menu-bar/scripts/prepare-homebrew-update-test.mjs",
    );
    expect(packageJson.scripts["menu-bar:update-test:sparkle"]).toBe(
      "node apps/menu-bar/scripts/prepare-sparkle-update-test.mjs",
    );
    expect(packageJson.scripts["menu-bar:notarize"]).toBe(
      "node apps/menu-bar/scripts/notarize-release-artifact.mjs",
    );
  });

  it("builds universal release apps for Intel and Apple silicon Macs", () => {
    const appScript = read("scripts/build-release-app.mjs");
    const readme = read("README.md");
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );

    expect(appScript).toContain(
      'const RELEASE_ARCHITECTURES = ["arm64", "x86_64"]',
    );
    expect(appScript).toContain(
      "`${architecture}-apple-macosx${minimumMacOSVersion}`",
    );
    expect(appScript).toContain('"--triple"');
    expect(appScript).toContain('"lipo", ["-create"');
    expect(appScript).toContain('"lipo", ["-archs"');
    expect(appScript).toContain("verifyAppArchitectures(appDirectory)");
    expect(appScript).toContain("Unexpected release architectures");
    expect(readme).toContain("Intel and Apple silicon Macs");
    expect(releaseDocs).toContain("Intel and Apple silicon Macs");
  });

  it("supports local update testing with release metadata overrides", () => {
    const metadataScript = read("scripts/release-metadata.mjs");
    const appScript = read("scripts/build-release-app.mjs");
    const packageScript = read("scripts/package-release.mjs");
    const caskScript = read("scripts/generate-homebrew-cask.mjs");
    const appcastScript = read("scripts/generate-appcast.mjs");
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );

    expect(metadataScript).toContain("YTM_MENU_BAR_VERSION");
    expect(metadataScript).toContain("YTM_MENU_BAR_BUILD_NUMBER");
    expect(metadataScript).toContain("YTM_MENU_BAR_APPCAST_URL");
    expect(metadataScript).toContain("YTM_MENU_BAR_LOCAL_BUILD");
    expect(metadataScript).toContain("function localBuildVersion");
    expect(metadataScript).toContain("function localBuildNumber");
    expect(metadataScript).toContain("displayVersion");
    expect(metadataScript).toContain("baseVersion");
    expect(appScript).toContain("readReleaseMetadata");
    expect(packageScript).toContain("readReleaseMetadata");
    expect(caskScript).toContain("readReleaseMetadata");
    expect(appcastScript).toContain("readReleaseMetadata");
    expect(appcastScript).toContain('argValue("archive-url"');
    expect(appcastScript).toContain('"release-base-url"');
    expect(appcastScript).toContain('argValue("release-notes-url"');
    expect(appcastScript).toContain("archiveUrl || undefined");
    expect(appcastScript).toContain("defaultReleaseNotesUrl");
    expect(releaseDocs).toContain("Keep production and test feeds separate");
    expect(releaseDocs).toContain("YTM_MENU_BAR_APPCAST_URL");
    expect(releaseDocs).toContain("Local Sparkle Update Test");
    expect(releaseDocs).toContain("Local Homebrew Update Test");
  });

  it("provides callable update path harnesses for Sparkle and Homebrew", () => {
    const sparkleHarness = read("scripts/prepare-sparkle-update-test.mjs");
    const homebrewHarness = read("scripts/prepare-homebrew-update-test.mjs");
    const caskScript = read("scripts/generate-homebrew-cask.mjs");
    const template = read("release/homebrew/ytm-menu-bar.rb.template");

    expect(sparkleHarness).toContain("buildReleaseApp");
    expect(sparkleHarness).toContain("packageRelease");
    expect(sparkleHarness).toContain("generateAppcast");
    expect(sparkleHarness).toContain("SPARKLE_PUBLIC_ED_KEY");
    expect(sparkleHarness).toContain("generate_keys");
    expect(sparkleHarness).toContain('argValue("key-account"');
    expect(sparkleHarness).toContain('argValue("public-ed-key"');
    expect(sparkleHarness).toContain("sign_update");
    expect(sparkleHarness).toContain(
      "const archiveName = `YTM-Menu-Bar-${newVersion}.pkg`",
    );
    expect(sparkleHarness).toContain('type="application/octet-stream"');
    expect(sparkleHarness).toContain("serveCommand");
    expect(sparkleHarness).toContain("installOldCommand");
    expect(sparkleHarness).toContain("verifyUpdatedVersionCommand");
    expect(sparkleHarness).toContain("assertSafeOutputRoot");
    expect(sparkleHarness).not.toContain('run("sudo"');
    expect(sparkleHarness).not.toContain('execFileSync("sudo"');

    expect(homebrewHarness).toContain("packageRelease");
    expect(homebrewHarness).toContain("generateHomebrewCask");
    expect(homebrewHarness).toContain("pathToFileURL");
    expect(homebrewHarness).toContain(
      "const oldPackage = await withReleaseMetadata",
    );
    expect(homebrewHarness).toContain(
      "const newPackage = await withReleaseMetadata",
    );
    expect(homebrewHarness).toContain("HOMEBREW_NO_REQUIRE_TAP_TRUST=1");
    expect(homebrewHarness).toContain("brew tap");
    expect(homebrewHarness).toContain("brew upgrade --cask ytm-menu-bar");
    expect(homebrewHarness).toContain("brew uninstall --cask ytm-menu-bar");
    expect(homebrewHarness).toContain("promote-new-cask.sh");
    expect(homebrewHarness).toContain("assertSafeOutputRoot");
    expect(caskScript).toContain("YTM_MENU_BAR_HOMEBREW_URL");
    expect(caskScript).toContain("defaultPackageUrl");
    expect(template).toContain('url "{{URL}}"');
  });

  it("ships menu bar releases with Developer ID signing and notarization", () => {
    const workflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );
    const buildScript = read("scripts/build-release-app.mjs");
    const packageScript = read("scripts/package-release.mjs");
    const notarizeScript = read("scripts/notarize-release-artifact.mjs");

    expect(workflow).toContain("Import Developer ID certificates");
    expect(workflow).toContain("CERTIFICATE_PASSWORD");
    expect(workflow).toContain("DEVELOPER_ID_APPLICATION_P12_BASE64");
    expect(workflow).toContain("DEVELOPER_ID_INSTALLER_P12_BASE64");
    expect(workflow).toContain("APP_STORE_CONNECT_KEY_ID");
    expect(workflow).toContain("APP_STORE_CONNECT_ISSUER_ID");
    expect(workflow).toContain("APP_STORE_CONNECT_PRIVATE_KEY_BASE64");
    expect(workflow).toContain("APP_STORE_CONNECT_PRIVATE_KEY=");
    expect(workflow).toContain("Select notarization-capable Xcode");
    expect(workflow).toContain("Xcode_26*.app");
    expect(workflow).toContain("Individual API Keys");
    expect(workflow).toContain("security import");
    expect(workflow).toContain("security set-key-partition-list");
    expect(workflow).toContain("Developer ID Application identity");
    expect(workflow).toContain("Developer ID Installer identity");
    expect(workflow).toContain("Build direct app");
    expect(workflow).toContain('YTM_MENU_BAR_LOCAL_BUILD: "0"');
    expect(workflow).toContain("--require-sparkle-public-key");
    expect(workflow).toContain("Notarize direct app");
    expect(workflow).toContain("Notarize direct package");
    expect(workflow).toContain("Notarize Homebrew app");
    expect(workflow).toContain("Notarize Homebrew package");
    expect(workflow).toContain("menu-bar:notarize");
    expect(workflow).toContain('--app="apps/menu-bar/.build/release-apps');
    expect(workflow).toContain("group: pages");
    expect(workflow).toContain("queue: max");
    expect(workflow).toContain("cancel-in-progress: false");
    expect(workflow).toContain("Resolve published Windows tray release");
    expect(workflow).toContain(
      "scripts/ci/resolve-published-windows-tray-release.sh",
    );
    expect(workflow).toContain("Generate appcast");
    expect(workflow).toContain(
      "apps/menu-bar/.build/packages/YTM-Menu-Bar-${YTM_MENU_BAR_VERSION}.pkg",
    );
    expect(workflow).not.toContain("Create Sparkle archive");
    expect(workflow).not.toContain("apps/menu-bar/.build/sparkle/*.zip");
    expect(workflow).toContain(
      "name: YTM Menu Bar ${{ env.YTM_MENU_BAR_VERSION }}",
    );
    expect(workflow).toContain("make_latest: false");
    expect(workflow).toContain("actions/upload-pages-artifact@v5");
    expect(workflow).toContain("actions/deploy-pages@v5");
    expect(buildScript).toContain("sparkleNestedCode");
    expect(buildScript).toContain("Updater.app");
    expect(buildScript).toContain("XPCServices/Downloader.xpc");
    expect(buildScript).toContain("XPCServices/Installer.xpc");
    expect(buildScript).toContain("Autoupdate");
    expect(buildScript).toContain('"--deep", "--strict"');
    expect(packageScript).toContain("prebuiltAppDirectory");
    expect(notarizeScript).toContain("notarytool");
    expect(notarizeScript).toContain("--wait");
    expect(notarizeScript).toContain('submitResult.status !== "Accepted"');
    expect(notarizeScript).toContain('"log"');
    expect(notarizeScript).toContain("stapler");
    expect(notarizeScript).toContain('stapler", "staple');
    expect(notarizeScript).toContain('stapler", "validate');
    expect(notarizeScript).toContain("ditto");
    expect(notarizeScript).toContain("APP_STORE_CONNECT_PRIVATE_KEY");
    expect(releaseDocs).toContain("signed with Developer ID");
    expect(releaseDocs).toContain("notarized by");
    expect(releaseDocs).toContain("selects Xcode 26 or newer");
    expect(releaseDocs).toContain("component-scoped artifact pages");
    expect(releaseDocs).toContain("repository-wide latest release");
    expect(releaseDocs).toContain("APP_STORE_CONNECT_PRIVATE_KEY_BASE64");
    expect(releaseDocs).not.toContain("ad-hoc signed");
  });

  it("builds signed menu bar candidates without publishing them", () => {
    const workflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );

    expect(workflow).toContain("workflow_dispatch:");
    expect(workflow).toContain(
      "description: Menu bar version to build as a non-publishing candidate",
    );
    expect(workflow).toContain(
      "Menu bar release candidates must run from the default branch.",
    );
    expect(workflow).toContain("REQUESTED_MENU_BAR_VERSION");
    expect(workflow).toMatch(
      /- name: Upload menu bar release candidate\n\s+if: github\.event_name == 'workflow_dispatch'\n\s+uses: actions\/upload-artifact@v7/,
    );
    expect(workflow).toContain(
      "name: YTM-Menu-Bar-${{ env.YTM_MENU_BAR_VERSION }}-candidate",
    );
    expect(workflow).toContain("apps/menu-bar/.build/packages/*.pkg");
    expect(workflow).toContain("apps/menu-bar/.build/appcast/**");
    expect(workflow).toContain("apps/menu-bar/.build/homebrew/Casks/*.rb");
    expect(workflow).toContain("if-no-files-found: error");
    expect(workflow).toContain("compression-level: 0");
    expect(workflow).toContain("retention-days: 14");
    expect(workflow).toMatch(
      /- name: Publish GitHub Release\n\s+if: github\.event_name == 'push'/,
    );
    expect(workflow).toMatch(
      /- name: Upload GitHub Pages artifact\n\s+if: github\.event_name == 'push'/,
    );
    expect(workflow).toMatch(
      /- name: Deploy appcast to GitHub Pages\n\s+if: github\.event_name == 'push'/,
    );
    expect(workflow).toMatch(
      /- name: Check out Homebrew tap\n\s+if: github\.event_name == 'push'/,
    );
    expect(workflow).toMatch(
      /- name: Update Homebrew cask\n\s+if: github\.event_name == 'push'/,
    );
  });

  it("documents component-scoped release discovery", () => {
    const releaseStrategy = readFileSync(
      resolve(process.cwd(), "docs/release-strategy.md"),
      "utf-8",
    );
    const extensionWorkflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/release.yml"),
      "utf-8",
    );
    const menuBarWorkflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );

    expect(releaseStrategy).toContain("vX.Y.Z");
    expect(releaseStrategy).toContain("menu-bar-vX.Y.Z");
    expect(releaseStrategy).toContain("GitHub exposes a single");
    expect(releaseStrategy).toContain(
      "Extension releases set `make_latest: true`",
    );
    expect(releaseStrategy).toContain(
      "Companion app releases set `make_latest: false`",
    );
    expect(releaseStrategy).toContain(
      "Companion release notes are curated, versioned files",
    );
    expect(extensionWorkflow).toContain("fetch-depth: 0");
    expect(extensionWorkflow).toContain("Resolve extension release metadata");
    expect(extensionWorkflow).toContain(
      "Extension releases must use vX.Y.Z tags",
    );
    expect(extensionWorkflow).toContain("PREVIOUS_EXTENSION_TAG");
    expect(extensionWorkflow).toContain("git tag -l 'v[0-9]*'");
    expect(extensionWorkflow).toContain(
      "previous_tag: ${{ env.PREVIOUS_EXTENSION_TAG }}",
    );
    expect(releaseStrategy).toContain("menu-bar/install.html");
    expect(releaseStrategy).toContain("connected-apps/");
    expect(releaseStrategy).toContain("windows-tray/install.html");
    expect(releaseStrategy).toContain("ytm-enhancer/cli/");
    expect(releaseStrategy).toContain("menu-bar/appcast.xml");
    expect(releaseStrategy).toContain("releases.json");
    expect(extensionWorkflow).toContain(
      "name: YTM Enhancer ${{ env.YTM_EXTENSION_VERSION }}",
    );
    expect(extensionWorkflow).toContain("make_latest: true");
    expect(menuBarWorkflow).toContain("fetch-depth: 0");
    expect(menuBarWorkflow).toContain(
      "body_path: apps/menu-bar/release/notes/${{ env.YTM_MENU_BAR_VERSION }}.md",
    );
    expect(menuBarWorkflow).not.toContain("PREVIOUS_MENU_BAR_TAG");
    expect(menuBarWorkflow).not.toContain("previous_tag:");
    expect(menuBarWorkflow).toContain("make_latest: false");
  });

  it("builds menu bar release artifacts from the pushed tag version", () => {
    const workflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );

    expect(workflow).toContain('version="${GITHUB_REF_NAME#menu-bar-v}"');
    expect(workflow).toContain("menu-bar-vX.Y.Z");
    expect(workflow).toContain(
      'IFS=. read -r major minor patch <<< "$version"',
    );
    expect(workflow).toContain(
      "build_number=$((major * 1000000 + minor * 1000 + patch))",
    );
    expect(workflow).toContain("YTM_MENU_BAR_VERSION=$version");
    expect(workflow).toContain("YTM_MENU_BAR_BUILD_NUMBER=$build_number");
    expect(workflow).toContain('echo "YTM_MENU_BAR_VERSION=$version"');
    expect(workflow).toContain(
      'echo "YTM_MENU_BAR_BUILD_NUMBER=$build_number"',
    );
  });

  it("runs Swift unit tests from macOS release gates", () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(process.cwd(), "package.json"), "utf-8"),
    ) as { scripts: Record<string, string> };
    const releaseWorkflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );
    const updateWorkflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-update-path.yml"),
      "utf-8",
    );
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );

    expect(packageJson.scripts["menu-bar:test"]).toBe(
      "swift test --package-path apps/menu-bar",
    );
    expect(releaseWorkflow).toContain("pnpm run menu-bar:test");
    expect(updateWorkflow).toContain("pnpm run menu-bar:test");
    expect(releaseDocs).toContain("pnpm run menu-bar:test");
  });

  it("signs Sparkle appcasts from the decoded CI key file", () => {
    const workflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );

    expect(workflow).toContain("SPARKLE_PRIVATE_ED_KEY_BASE64");
    expect(workflow).toContain("--ed-key-file sparkle_ed_private_key");
    expect(workflow).toContain("Sparkle/bin/sign_update");
    expect(workflow).toContain("! -path '*/old_dsa_scripts/*'");
    expect(workflow).toContain("sparkle:edSignature");
    expect(workflow).not.toContain("generate_keys");
  });

  it("runs menu bar update path harnesses in macOS CI", () => {
    const workflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-update-path.yml"),
      "utf-8",
    );
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );

    expect(workflow).toContain("Menu Bar Update Path Tests");
    expect(workflow).toContain("workflow_dispatch");
    expect(workflow).toContain("runs-on: macos-latest");
    expect(workflow).toContain("pnpm run menu-bar:update-test:sparkle");
    expect(workflow).toContain("pnpm run menu-bar:update-test:homebrew");
    expect(workflow).toContain("generate_keys");
    expect(workflow).toContain("SPARKLE_TEST_PORT");
    expect(workflow).toContain("--bind 127.0.0.1");
    expect(workflow).toContain("sparkle-http-server.log");
    expect(workflow).toContain('kill -0 "$server_pid"');
    expect(workflow).toContain("curl -fsS");
    expect(workflow).toContain("sudo installer");
    expect(workflow).toContain("HOMEBREW_NO_REQUIRE_TAP_TRUST");
    expect(workflow).toContain("brew install --cask");
    expect(workflow).toContain("brew update");
    expect(workflow).toContain("brew upgrade --cask ytm-menu-bar");
    expect(workflow).toContain("brew uninstall --cask ytm-menu-bar");
    expect(workflow).not.toContain("SPARKLE_PRIVATE_ED_KEY_BASE64");
    expect(releaseDocs).toContain("CI Update Path Tests");
    expect(releaseDocs).toContain("throwaway Sparkle EdDSA key");
    expect(releaseDocs).toContain("interactive macOS update UI");
  });

  it("updates the Homebrew tap through a repository deploy key", () => {
    const workflow = readFileSync(
      resolve(process.cwd(), ".github/workflows/menu-bar-release.yml"),
      "utf-8",
    );
    const releaseDocs = readFileSync(
      resolve(process.cwd(), "docs/menu-bar-release.md"),
      "utf-8",
    );

    expect(workflow).toContain("repository: gormanity/homebrew-tap");
    expect(workflow).toContain(
      "ssh-key: ${{ secrets.HOMEBREW_TAP_DEPLOY_KEY }}",
    );
    expect(workflow).not.toContain("HOMEBREW_TAP_TOKEN");
    expect(releaseDocs).toContain("HOMEBREW_TAP_DEPLOY_KEY");
    expect(releaseDocs).not.toContain("HOMEBREW_TAP_TOKEN");
  });

  it("defines a Homebrew cask template where Brew owns updates", () => {
    const template = read("release/homebrew/ytm-menu-bar.rb.template");
    const caskScript = read("scripts/generate-homebrew-cask.mjs");

    expect(template).toContain('cask "ytm-menu-bar" do');
    expect(template).toContain("regex(/^menu-bar-v");
    expect(template).toContain("YTM-Menu-Bar-Homebrew-#{version}.pkg");
    expect(template).toContain('url "{{URL}}"');
    expect(template).toContain('sha256 "{{SHA256}}"');
    expect(template).toContain("depends_on macos: :ventura");
    expect(template).not.toContain('depends_on macos: ">= :ventura"');
    expect(template).toContain('pkg "YTM-Menu-Bar-Homebrew-#{version}.pkg"');
    expect(template).toContain("pkgutil:");
    expect(template).toContain("brew upgrade --cask ytm-menu-bar");
    expect(template).not.toContain("auto_updates true");
    expect(template).not.toContain("sha256 :no_check");
    expect(caskScript).toContain("${metadata.githubReleaseTagPrefix}");
  });
});
