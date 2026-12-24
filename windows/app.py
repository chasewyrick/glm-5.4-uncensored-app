"""GLM-5.4 Uncensored — Windows desktop app.

A thin pywebview (WebView2) host around the shared web UI in ``web/``.
The UI talks directly to the OpenUncensored API with the key the user saves
locally; this wrapper adds native window chrome, external-link handling and
persistent WebView storage (localStorage lives in %APPDATA%\\GLM54Chat\\webview).
"""

from __future__ import annotations

import ctypes
import json
import os
import sys
import webbrowser
from pathlib import Path

APP_NAME = "GLM-5.4 Uncensored"
APP_VERSION = "1.0.0"
DEFAULT_WIDTH = 1120
DEFAULT_HEIGHT = 840
MIN_WIDTH = 420
MIN_HEIGHT = 640
BG_COLOR = "#070a12"


def bundle_root() -> Path:
    """Directory containing bundled resources (works frozen and from source)."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(getattr(sys, "_MEIPASS"))
    return Path(__file__).resolve().parent.parent


def find_web_dir() -> Path:
    candidates = [
        bundle_root() / "web",
        Path(__file__).resolve().parent.parent / "web",
        Path.cwd() / "web",
    ]
    for candidate in candidates:
        if (candidate / "index.html").is_file():
            return candidate
    return candidates[0]


def config_dir() -> Path:
    base = os.environ.get("APPDATA") or str(Path.home())
    path = Path(base) / "GLM54Chat"
    try:
        path.mkdir(parents=True, exist_ok=True)
    except OSError:
        path = Path.home() / ".glm54chat"
        path.mkdir(parents=True, exist_ok=True)
    return path


def load_window_state() -> dict:
    try:
        raw = (config_dir() / "window.json").read_text(encoding="utf-8")
        data = json.loads(raw)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}


def save_window_state(window) -> None:
    try:
        width = int(window.width)
        height = int(window.height)
        if width < MIN_WIDTH or height < MIN_HEIGHT:
            return
        state = {"width": min(width, 6000), "height": min(height, 4000)}
        (config_dir() / "window.json").write_text(json.dumps(state), encoding="utf-8")
    except Exception:
        pass


def apply_dark_titlebar(window) -> None:
    """Ask DWM to draw the title bar in dark mode on Windows 10/11."""
    try:
        native = getattr(window, "native", None)
        if native is None:
            return
        handle = getattr(native, "Handle", None)
        hwnd = int(handle.ToInt64()) if handle is not None else int(native)
        value = ctypes.c_int(1)
        dwmapi = ctypes.windll.dwmapi
        for attribute in (20, 19):  # DWMWA_USE_IMMERSIVE_DARK_MODE (new, legacy)
            result = dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd),
                ctypes.c_uint(attribute),
                ctypes.byref(value),
                ctypes.sizeof(value),
            )
            if result == 0:
                break
        # Match the native caption colour on Windows 11 where supported.
        caption = ctypes.c_uint(0x00120A07)  # COLORREF 0x00BBGGRR -> #070a12
        try:
            dwmapi.DwmSetWindowAttribute(
                ctypes.c_void_p(hwnd), ctypes.c_uint(35), ctypes.byref(caption), ctypes.sizeof(caption)
            )
        except Exception:
            pass
    except Exception:
        pass


def fatal_dialog(title: str, message: str) -> None:
    try:
        ctypes.windll.user32.MessageBoxW(None, message, title, 0x10)
    except Exception:
        print(f"{title}: {message}", file=sys.stderr)


class NativeApi:
    """Methods exposed to JavaScript as window.pywebview.api.*"""

    def open_external(self, url: str) -> bool:
        try:
            if isinstance(url, str) and url.lower().startswith(("https://", "http://")):
                return bool(webbrowser.open(url))
        except Exception:
            pass
        return False

    def get_version(self) -> str:
        return APP_VERSION

    def get_platform(self) -> str:
        return "windows"


def main() -> int:
    web_dir = find_web_dir()
    index = web_dir / "index.html"
    if not index.is_file():
        fatal_dialog(APP_NAME, f"The web UI was not found.\n\nExpected:\n{index}")
        return 1

    try:
        import webview  # type: ignore
    except Exception as exc:  # pragma: no cover
        fatal_dialog(APP_NAME, f"Could not load pywebview.\n\n{exc}")
        return 1

    smoke = "--smoke" in sys.argv
    state = load_window_state()
    width = max(MIN_WIDTH, int(state.get("width", DEFAULT_WIDTH)))
    height = max(MIN_HEIGHT, int(state.get("height", DEFAULT_HEIGHT)))
    def find_icon():
        for candidate in (
            bundle_root() / "assets" / "app.ico",
            Path(__file__).resolve().parent / "app.ico",
            Path(__file__).resolve().parent.parent / "windows" / "app.ico",
        ):
            if candidate.is_file():
                return candidate
        return None

    icon_file = find_icon()

    storage = config_dir() / "webview"
    try:
        storage.mkdir(parents=True, exist_ok=True)
    except OSError:
        pass

    window = webview.create_window(
        APP_NAME,
        url=index.as_uri(),
        js_api=NativeApi(),
        width=width,
        height=height,
        min_size=(MIN_WIDTH, MIN_HEIGHT),
        resizable=True,
        background_color=BG_COLOR,
        text_select=True,
        zoomable=True,
        confirm_close=False,
        hidden=smoke,
    )

    def on_shown():
        apply_dark_titlebar(window)

    def smoke_path() -> Path:
        override = os.environ.get("GLM54_SMOKE_LOG")
        return Path(override) if override else config_dir() / "smoke.log"

    def on_loaded():
        if not smoke:
            return
        try:
            info = window.evaluate_js(
                "JSON.stringify({title: document.title, chips: document.querySelectorAll('.chip').length, app: !!document.getElementById('input')})"
            )
            result = f"SMOKE_OK {info}"
        except Exception as exc:
            result = f"SMOKE_FAIL {exc!r}"
        try:
            smoke_path().write_text(result + "\n", encoding="utf-8")
        except Exception:
            pass
        try:
            print(result, flush=True)
        except Exception:
            pass
        try:
            window.destroy()
        except Exception:
            pass

    def on_closing():
        save_window_state(window)

    try:
        window.events.shown += on_shown
    except Exception:
        pass
    try:
        window.events.loaded += on_loaded
    except Exception:
        pass
    try:
        window.events.closing += on_closing
    except Exception:
        pass

    try:
        webview.start(
            gui="edgechromium",
            debug=bool(os.environ.get("GLM54_DEBUG")),
            private_mode=False,
            storage_path=str(storage),
            icon=str(icon_file) if icon_file else None,
        )
    except Exception as exc:
        fatal_dialog(
            APP_NAME,
            "The app needs the Microsoft Edge WebView2 Runtime, which could not be started.\n\n"
            "Install it for free from:\nhttps://go.microsoft.com/fwlink/p/?LinkId=2124703\n\n"
            f"Details: {exc}",
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
