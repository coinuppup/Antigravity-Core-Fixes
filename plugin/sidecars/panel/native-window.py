"""Plugin-owned native workbench window (Cocoa / WebView2)."""
import json
import logging
import os
import sys
import threading
from pathlib import Path
from urllib.parse import urlparse


def main():
    configuration = Path(os.environ['AGCF_NATIVE_WINDOW_CONFIG'])
    settings = json.loads(configuration.read_text(encoding='utf-8'))
    configuration.unlink(missing_ok=True)
    url = settings['url']
    parsed = urlparse(url)
    if parsed.scheme != 'http' or parsed.hostname != '127.0.0.1':
        raise ValueError('Invalid plugin window URL')
    import webview
    logging.getLogger('pywebview').setLevel(logging.CRITICAL)

    closing = {'allowed': False, 'checking': False}

    class Bridge:
        def close_window(self):
            # Recheck at actual destruction: new edits may have occurred while
            # the destination was restoring its content.
            allowed = window.evaluate_js('window.__agcfCanCloseWindow ? window.__agcfCanCloseWindow() : false')
            if not allowed:
                window.evaluate_js("window.__agcfWindowNotice?.('当前仍有未保存内容，请保存后再关闭窗口。')")
                return False
            closing['allowed'] = True
            window.destroy()
            return True

    window = webview.create_window('Core Fixes 工作台', url, js_api=Bridge(),
                                  width=1200, height=850, min_size=(560, 420),
                                  background_color='#F6F7F9', text_select=True)

    def can_close():
        if closing['allowed']:
            return True
        if closing['checking']:
            return False
        closing['checking'] = True

        def check():
            try:
                allowed = window.evaluate_js('window.__agcfCanCloseWindow ? window.__agcfCanCloseWindow() : true')
                if allowed:
                    closing['allowed'] = True
                    window.destroy()
                else:
                    window.evaluate_js("window.__agcfWindowNotice?.('请先保存未保存的文件和批注。')")
            finally:
                closing['checking'] = False

        # Cocoa dispatches closing on the GUI thread. Never wait for JS there.
        threading.Thread(target=check, daemon=True).start()
        return False

    window.events.closing += can_close
    webview.start(gui='edgechromium' if sys.platform == 'win32' else 'cocoa',
                  private_mode=False, storage_path=settings['storage'])
    # This process owns one window only. Cocoa RPC threads can otherwise keep
    # Python alive after the native event loop has stopped.
    os._exit(0)


if __name__ == '__main__':
    try:
        main()
    except Exception:
        print('Core Fixes native window could not start.', file=sys.stderr)
        sys.exit(1)
