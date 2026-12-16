"""Private stdio helper for a single Agentic run. Never use global input."""
import json
import secrets
import sys
from importlib.metadata import version

import psutil
import win32gui
import win32process

if version('windows-mcp') != '0.8.5':
    raise RuntimeError('Unexpected windows-mcp version')


def list_windows(owner):
    windows = []

    def visit(hwnd, _):
        try:
            if not win32gui.IsWindowVisible(hwnd) or not win32gui.IsWindowEnabled(hwnd):
                return
            title = win32gui.GetWindowText(hwnd).strip()
            kind = win32gui.GetClassName(hwnd)
            if not title or kind in ('Progman', 'WorkerW', 'Shell_TrayWnd'):
                return
            pid = win32process.GetWindowThreadProcessId(hwnd)[1]
            if kind == 'ApplicationFrameWindow':
                children = []

                def child(handle, _):
                    if (win32gui.IsWindowVisible(handle)
                            and win32gui.GetClassName(handle) == 'Windows.UI.Core.CoreWindow'):
                        children.append(handle)

                win32gui.EnumChildWindows(hwnd, child, None)
                if len(children) != 1:
                    return
                hwnd = children[0]
                pid = win32process.GetWindowThreadProcessId(hwnd)[1]
            if pid != owner:
                windows.append({'hwnd': hwnd, 'pid': pid, 'title': title[:160],
                                'app': psutil.Process(pid).name()})
        except (win32gui.error, psutil.Error):
            return

    win32gui.EnumWindows(visit, None)
    return windows


if __name__ == '__main__' and sys.argv[1] == '--list':
    print(json.dumps(list_windows(int(sys.argv[2]))))
    sys.exit(0)

from fastmcp import FastMCP
from windows_mcp import uia
from windows_mcp.uia.core import _AutomationClient, _get_automation3


def configure_automation():
    # Windows-MCP 0.8.5 uses the older client by default. Both lookups and
    # traversal must use the same non-focusing client in this helper process.
    client = _AutomationClient.instance()
    automation = _get_automation3()
    automation.AutoSetFocus = False
    if automation.AutoSetFocus:
        raise RuntimeError('Cannot disable automatic focus')
    client.IUIAutomation = automation
    client.ViewWalker = automation.RawViewWalker


def perform_action(handle, node, action, text, foreground):
    target = win32gui.GetAncestor(handle, 2)
    if not foreground or not target:
        return 'focus_changed'
    if action == 'invoke' and not text:
        if foreground != target:
            # XAML buttons can activate their frame even with AutoSetFocus off.
            pattern = node.GetPattern(uia.PatternId.LegacyIAccessiblePattern)
            if not pattern:
                return 'background_unavailable'
            dispatch = pattern.DoDefaultAction
        else:
            dispatch = node.GetPattern(uia.PatternId.InvokePattern).Invoke
    elif action == 'set_text':
        pattern = node.GetPattern(uia.PatternId.ValuePattern)
        dispatch = lambda: pattern.SetValue(text)
    else:
        raise RuntimeError('Invalid action')
    if win32gui.GetForegroundWindow() != foreground:
        return 'focus_changed'
    ok = dispatch()
    if win32gui.GetForegroundWindow() != foreground:
        return 'focus_changed'
    if not ok:
        raise RuntimeError('Operation failed')
    return 'ok'


server = FastMCP('computer-use')
elements = {}


def window():
    if (not process.is_running() or not win32gui.IsWindowVisible(hwnd)
            or win32process.GetWindowThreadProcessId(hwnd)[1] != pid):
        raise RuntimeError('Window unavailable')
    root = uia.ControlFromHandle(hwnd)
    if not root or root.ProcessId != pid or root.IsPassword:
        raise RuntimeError('Window unavailable')
    return root


session = secrets.token_hex(16)


def checked_window():
    root = window()
    if tuple(root.GetRuntimeId()) != root_id or win32gui.GetWindowText(hwnd) != title:
        raise RuntimeError('Window changed')
    return root


@server.tool
async def identify() -> str:
    checked_window()
    return json.dumps({'app': process.name(), 'title': title[:160], 'session': session})


def describe(node):
    kind = node.ControlTypeName
    row = {'type': kind, 'name': node.Name[:120]}
    if kind == 'ButtonControl' and node.IsEnabled and node.GetPattern(uia.PatternId.InvokePattern):
        row['action'] = 'invoke'
    elif kind in ('EditControl', 'DocumentControl'):
        value = node.GetPattern(uia.PatternId.ValuePattern)
        if value:
            row['value'] = value.Value[:512]
            if node.IsEnabled and not value.IsReadOnly and len(value.Value) <= 512:
                row['action'] = 'set_text'
    return row


def controls():
    stack = [checked_window()]
    for _ in range(512):
        if not stack:
            break
        node = stack.pop()
        if node.ProcessId != pid or node.IsPassword:
            continue
        if not node.IsOffscreen and node.ControlTypeName in (
                'ButtonControl', 'TextControl', 'EditControl', 'DocumentControl'):
            yield node
        stack.extend(reversed(node.GetChildren()[:256]))


@server.tool
async def observe(grant: str) -> str:
    if grant != session:
        raise RuntimeError('Expired session')
    elements.clear()
    rows = []
    for node in controls():
        row = describe(node)
        if 'action' in row:
            key = secrets.token_hex(8)
            elements[key] = (tuple(node.GetRuntimeId()), row.copy())
            row['id'] = key
        rows.append(row)
        if len(rows) >= 100:
            break
    checked_window()
    return json.dumps(rows)


@server.tool
async def act(element: str, action: str, text: str = '') -> str:
    foreground = win32gui.GetForegroundWindow()
    target = elements.get(element)
    elements.clear()
    if not target or target[1].get('action') != action or len(text) > 512:
        raise RuntimeError('Invalid element')
    for node in controls():
        if tuple(node.GetRuntimeId()) != target[0]:
            continue
        if describe(node) != target[1]:
            break
        checked_window()
        return perform_action(hwnd, node, action, text, foreground)
    raise RuntimeError('Element changed or operation failed')


if __name__ == '__main__':
    configure_automation()
    if sys.argv[1] == '--check':
        print('.'.join(map(str, sys.version_info[:3])))
        sys.exit(0)
    hwnd, pid = map(int, sys.argv[1:])
    process = psutil.Process(pid)
    root_id = tuple(window().GetRuntimeId())
    title = win32gui.GetWindowText(hwnd)
    server.run(transport='stdio')
