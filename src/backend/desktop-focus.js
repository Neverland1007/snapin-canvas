// JavaScript for Automation (osascript). Only the three status words leave this process.
// Never execute code in a page, assign a tab URL, or activate an unrelated browser.
function browserFamily(id) {
  switch (id.toLowerCase()) {
    case 'company.thebrowser.dia': return 'dia';
    case 'company.thebrowser.browser': return 'arc';
    case 'com.apple.safari':
    case 'com.apple.safaritechnologypreview': return 'safari';
    case 'com.google.chrome':
    case 'com.google.chrome.beta':
    case 'com.google.chrome.dev':
    case 'com.google.chrome.canary':
    case 'org.chromium.chromium':
    case 'com.microsoft.edgemac':
    case 'com.microsoft.edgemac.beta':
    case 'com.microsoft.edgemac.dev':
    case 'com.microsoft.edgemac.canary':
    case 'com.brave.browser':
    case 'com.brave.browser.beta':
    case 'com.brave.browser.nightly':
    case 'com.vivaldi.vivaldi':
    case 'com.operasoftware.opera': return 'chromium';
    default: return null;
  }
}

function isBoard(url, root) {
  if (typeof url !== 'string' || !url.startsWith(root)) return false;
  const rest = url.slice(root.length);
  return !rest || rest[0] === '?' || rest[0] === '#';
}

function findBoard(app, family, root) {
  let first;
  for (const win of app.windows()) {
    try {
      if ((family === 'chromium' || family === 'arc') && typeof win.mode === 'function' && win.mode() === 'incognito') continue;
      // Use one bulk get per window where supported. A closed tab or a
      // browser utility window must not prevent searching the next window.
      const tabs = win.tabs;
      let urls;
      try { urls = tabs.url(); } catch (_) {}
      if (!Array.isArray(urls)) {
        urls = tabs().map(tab => { try { return tab.url(); } catch (_) { return null; } });
      }
      for (let i = 0; i < urls.length; i++) {
        const url = urls[i];
        if (!isBoard(url, root)) continue;
        const match = {win, index:i, url};
        // A fragment survives project navigation and tab reordering even
        // in Safari, which has no scriptable persistent tab identifier.
        if (url.endsWith('#snapin-dock') && url.indexOf('#') === url.lastIndexOf('#')) return match;
        if (!first) first = match;
      }
    } catch (error) {
      if (error.errorNumber === -1743) throw error;
    }
  }
  return first;
}

function focusBoard(app, family, root) {
  const match = findBoard(app, family, root);
  if (!match) return 'missing';
  const win = match.win;
  const tab = win.tabs[match.index];
  // Check again immediately before selection in case the user has navigated.
  if (tab.url() !== match.url) return 'missing';
  if (family === 'safari') {
    if (win.miniaturized()) win.miniaturized = false;
    win.currentTab = tab;
  } else {
    if (win.minimized()) win.minimized = false;
    if (family === 'dia') tab.focus();
    else if (family === 'arc') tab.select();
    else win.activeTabIndex = match.index + 1;
  }
  // Dia's focus command raises its window. Its window index is read-only.
  if (family !== 'dia' && Number(win.index()) !== 1) win.index = 1;
  app.activate();
  return 'focused';
}

function run(args) {
  try {
    const root = typeof snapinRoot === 'string' ? snapinRoot : args[0];
    if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(root)) return 'fallback';
    ObjC.import('AppKit');
    const path = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString(root));
    const id = ObjC.unwrap($.NSBundle.bundleWithURL(path).bundleIdentifier);
    const family = browserFamily(id);
    if (!family) return 'fallback';
    if (!Number($.NSRunningApplication.runningApplicationsWithBundleIdentifier(id).count)) return 'missing';
    return focusBoard(Application(id), family, root);
  } catch (_) {
    // Automation denied, unsupported dictionary or browser quit mid-request.
    return 'fallback';
  }
}
