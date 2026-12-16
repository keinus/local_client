"""Opt-in live fixture. Only operate on explicitly identified test controls."""
import asyncio
import re
import sys
from pathlib import Path
from importlib.metadata import version

import psutil
import win32gui
import win32process
from fastmcp import FastMCP
from windows_mcp import uia
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'resources/computer-use'))
from server import configure_automation, perform_action

if version('windows-mcp') != '0.8.5':
    raise RuntimeError('Expected windows-mcp 0.8.5')

configure_automation()
app, handle, token = sys.argv[1:]
hwnd = int(handle)
pid = win32process.GetWindowThreadProcessId(hwnd)[1]
process = psutil.Process(pid)
server = FastMCP('scoped-uia-test')
keys = {'C': 'clearButton', '+': 'plusButton', '=': 'equalButton',
        **{n: f'num{n}Button' for n in '0123'}}
last_text = ''


def root():
    if not process.is_running() or win32process.GetWindowThreadProcessId(hwnd)[1] != pid:
        raise RuntimeError('Test window changed')
    if app == 'notepad':
        if (process.name().lower() != 'notepad.exe'
                or not re.fullmatch(r'pa-[a-f0-9]{8,32}', token)
                or token not in win32gui.GetWindowText(hwnd)):
            raise RuntimeError('Expected dedicated test document')
    elif app != 'calculator' or process.name().lower() != 'calculatorapp.exe':
        raise RuntimeError('Expected CalculatorApp')
    return uia.ControlFromHandle(hwnd)


def control(element):
    if (not element.Exists(1) or element.ProcessId != pid
            or element.IsPassword or not element.IsEnabled):
        raise RuntimeError('Invalid test element')
    return element


def editor():
    return control(root().DocumentControl(ClassName='RichEditD2DPT'))


@server.tool
async def observe() -> str:
    if app == 'notepad':
        actual = editor().GetTextPattern().DocumentRange.GetText(-1).rstrip('\r\n')
        if actual != last_text:
            raise RuntimeError('Unexpected document contents')
        return 'matched' if actual else 'empty'
    display = control(root().TextControl(AutomationId='CalculatorResults'))
    return re.sub(r'[^0-9.-]', '', display.Name)


@server.tool
async def act(value: str, delayed: bool = False) -> str:
    global last_text
    if delayed:
        await asyncio.sleep(1)
    foreground = win32gui.GetForegroundWindow()
    target = win32gui.GetAncestor(hwnd, 2)
    if app == 'notepad':
        if value not in ('', '한글 입력 확인 1'):
            raise ValueError('Unexpected test text')
        field = editor()
        if field.GetValuePattern().Value != last_text:
            raise RuntimeError('Document changed or write failed')
        outcome = perform_action(hwnd, field, 'set_text', value, foreground)
        last_text = value
    else:
        button = control(root().ButtonControl(AutomationId=keys[value]))
        outcome = perform_action(hwnd, button, 'invoke', '', foreground)
    if outcome != 'ok':
        raise RuntimeError(outcome)
    after = win32gui.GetForegroundWindow()
    if after != foreground:
        return 'target_activated' if after == target else 'other_focus_change'
    return 'background' if foreground != target else 'foreground'


if __name__ == '__main__':
    root()
    server.run(transport='stdio')
