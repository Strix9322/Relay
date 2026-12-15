#!/usr/bin/env python3
"""Linux (X11) computer driver for Relay: the counterpart of computer-native.ps1.

Speaks the same protocol: one JSON request per line on stdin, one JSON answer per line on stdout.
Needs python3-xlib and python3-pil (apt install python3-xlib python3-pil).
"""
import base64
import configparser
import glob
import io
import json
import os
import shlex
import subprocess
import sys
import time

try:
    from Xlib import X, XK, display as xdisplay
    from Xlib.ext import xtest
    from PIL import ImageGrab
except ImportError as error:  # reported to Relay as the reason the driver stopped
    sys.stderr.write('Computer Use on Linux needs python3-xlib and python3-pil: sudo apt install python3-xlib python3-pil (%s)\n' % error)
    sys.exit(2)

if not os.environ.get('DISPLAY'):
    sys.stderr.write('Computer Use on Linux needs an X11 session (DISPLAY is not set). Under Wayland, log in with "Ubuntu on Xorg".\n')
    sys.exit(2)

disp = xdisplay.Display()
root = disp.screen().root
original_pointer = None

MODIFIERS = {'ctrl': 'Control_L', 'control': 'Control_L', 'shift': 'Shift_L', 'alt': 'Alt_L',
             'win': 'Super_L', 'meta': 'Super_L', 'cmd': 'Super_L'}
KEYS = {'enter': 'Return', 'tab': 'Tab', 'escape': 'Escape', 'esc': 'Escape', 'backspace': 'BackSpace',
        'delete': 'Delete', 'del': 'Delete', 'space': 'space', 'insert': 'Insert', 'home': 'Home', 'end': 'End',
        'pageup': 'Prior', 'pagedown': 'Next', 'left': 'Left', 'right': 'Right', 'up': 'Up', 'down': 'Down',
        'arrowleft': 'Left', 'arrowright': 'Right', 'arrowup': 'Up', 'arrowdown': 'Down'}
BUTTONS = {'left': 1, 'middle': 2, 'right': 3}


def keycode_for(keysym):
    return disp.keysym_to_keycode(keysym)


def press_keycode(code, down):
    xtest.fake_input(disp, X.KeyPress if down else X.KeyRelease, code)


def tap(code, shifted=False):
    shift = keycode_for(XK.string_to_keysym('Shift_L'))
    if shifted:
        press_keycode(shift, True)
    press_keycode(code, True)
    press_keycode(code, False)
    if shifted:
        press_keycode(shift, False)
    disp.sync()


def type_character(char):
    if char == '\n':
        tap(keycode_for(XK.string_to_keysym('Return')))
        return
    if char == '\t':
        tap(keycode_for(XK.string_to_keysym('Tab')))
        return
    keysym = ord(char) if ord(char) < 0x100 else 0x1000000 + ord(char)
    code = keycode_for(keysym)
    if code:
        # Index 1 of the keyboard mapping is the shifted symbol.
        shifted = disp.keycode_to_keysym(code, 0) != keysym and disp.keycode_to_keysym(code, 1) == keysym
        tap(code, shifted)
        return
    # A character the layout lacks (Polish letters on a US layout, emoji): borrow a spare keycode for a moment.
    spare = disp.display.info.max_keycode
    disp.change_keyboard_mapping(spare, [(keysym, keysym, keysym, keysym)])
    disp.sync()
    time.sleep(0.03)
    tap(spare)
    time.sleep(0.03)
    disp.change_keyboard_mapping(spare, [(0, 0, 0, 0)])
    disp.sync()


def move_to(x, y, glide=0):
    if glide > 0:
        start = root.query_pointer()
        steps = max(4, min(30, glide // 25))
        for step in range(1, steps + 1):
            nx = start.root_x + (x - start.root_x) * step // steps
            ny = start.root_y + (y - start.root_y) * step // steps
            xtest.fake_input(disp, X.MotionNotify, False, x=nx, y=ny)
            disp.sync()
            time.sleep(glide / 1000 / steps)
    xtest.fake_input(disp, X.MotionNotify, False, x=x, y=y)
    disp.sync()


def click(button, double):
    code = BUTTONS.get(button, 1)
    for _ in range(2 if double else 1):
        xtest.fake_input(disp, X.ButtonPress, code)
        xtest.fake_input(disp, X.ButtonRelease, code)
        disp.sync()
        time.sleep(0.05)


def key_combo(combo):
    parts = [part.strip().lower() for part in combo.split('+')]
    modifiers, key = [], parts[-1]
    for part in parts[:-1]:
        if part not in MODIFIERS:
            raise ValueError('Unknown modifier: ' + part)
        modifiers.append(keycode_for(XK.string_to_keysym(MODIFIERS[part])))
    if key in KEYS:
        keysym = XK.string_to_keysym(KEYS[key])
    elif len(key) > 1 and key[0] == 'f' and key[1:].isdigit():
        keysym = XK.string_to_keysym('F' + key[1:])
    elif len(key) == 1:
        keysym = ord(key)
    else:
        raise ValueError('Unknown key: ' + key)
    code = keycode_for(keysym)
    if not code:
        raise ValueError('The keyboard layout has no key: ' + key)
    for modifier in modifiers:
        press_keycode(modifier, True)
    press_keycode(code, True)
    press_keycode(code, False)
    for modifier in reversed(modifiers):
        press_keycode(modifier, False)
    disp.sync()


def screenshot(frame):
    x, y, width, height = frame
    image = ImageGrab.grab(bbox=(x, y, x + width, y + height), xdisplay=os.environ.get('DISPLAY')).convert('RGB')
    scale = min(1.0, 1568 / max(image.size))
    if scale < 1.0:
        image = image.resize((round(image.width * scale), round(image.height * scale)))
    buffer = io.BytesIO()
    image.save(buffer, 'JPEG', quality=78)
    return {'image': base64.b64encode(buffer.getvalue()).decode('ascii'), 'width': image.width, 'height': image.height}


def desktop_entries():
    folders = ['/usr/share/applications', '/usr/local/share/applications', os.path.expanduser('~/.local/share/applications'),
               '/var/lib/flatpak/exports/share/applications', os.path.expanduser('~/.local/share/flatpak/exports/share/applications'),
               '/var/lib/snapd/desktop/applications']
    for folder in folders:
        for path in glob.glob(os.path.join(folder, '*.desktop')):
            parser = configparser.RawConfigParser(strict=False, interpolation=None)
            try:
                parser.read(path, encoding='utf-8')
                entry = parser['Desktop Entry']
            except Exception:
                continue
            if entry.get('Type') == 'Application' and entry.get('NoDisplay', 'false').lower() != 'true' and entry.get('Name'):
                yield entry['Name'], path


def open_app(name):
    wanted = name.strip().lower()
    entries = list(desktop_entries())
    matches = [item for item in entries if item[0].lower() == wanted]
    if not matches:
        matches = [item for item in entries if item[0].lower().endswith(' ' + wanted)]
    if len({path for _, path in matches}) != 1:
        raise ValueError('Use the exact name of an installed app from the application menu.')
    title, path = matches[0]
    launcher = ['gio', 'launch', path] if subprocess.call(['which', 'gio'], stdout=subprocess.DEVNULL) == 0 else ['gtk-launch', os.path.basename(path)]
    subprocess.Popen(launcher, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    return {'ok': True, 'app': title}


def handle(request):
    global original_pointer
    op = request.get('op')
    if op == 'ready':
        return {'ready': True}
    if op == 'overlay':
        return {'ok': True}  # the overlay window is click-through and kept on top by Relay itself
    if op == 'release':
        if original_pointer:
            move_to(*original_pointer)
            original_pointer = None
        return {'ok': True}
    if op == 'open_app':
        return open_app(str(request.get('app', '')))
    frame = request.get('frame') or [0, 0, disp.screen().width_in_pixels, disp.screen().height_in_pixels]
    if op == 'screenshot':
        return screenshot(frame)
    if original_pointer is None:
        pointer = root.query_pointer()
        original_pointer = (pointer.root_x, pointer.root_y)
    if op in ('move', 'click', 'scroll', 'drag'):
        move_to(frame[0] + int(request.get('x', 0)), frame[1] + int(request.get('y', 0)), int(request.get('glide', 0)))
    if op == 'click':
        click(request.get('button') or 'left', bool(request.get('double')))
    elif op == 'drag':
        path = request.get('path') or []
        if len(path) < 2 or len(path) % 2 != 0:
            raise ValueError('Drag requires at least one destination point.')
        code = BUTTONS.get(request.get('button') or 'left', 1)
        drag_ms = int(request.get('dragMs', 0)) or 300
        seg_count = len(path) // 2
        per_seg = max(20, drag_ms // seg_count)
        xtest.fake_input(disp, X.ButtonPress, code)
        disp.sync()
        try:
            time.sleep(0.025)
            for idx in range(0, len(path), 2):
                move_to(frame[0] + int(path[idx]), frame[1] + int(path[idx + 1]), per_seg)
            time.sleep(0.025)
        finally:
            xtest.fake_input(disp, X.ButtonRelease, code)
            disp.sync()
    elif op == 'scroll':
        amount = int(request.get('amount', 0))
        code = 5 if amount > 0 else 4  # positive amounts scroll down
        for _ in range(abs(amount)):
            xtest.fake_input(disp, X.ButtonPress, code)
            xtest.fake_input(disp, X.ButtonRelease, code)
            disp.sync()
            time.sleep(0.015)
    elif op == 'type':
        for char in str(request.get('text', '')):
            type_character(char)
            time.sleep(0.008)
    elif op == 'key':
        key_combo(str(request.get('key', '')))
    elif op != 'move':
        raise ValueError('Unsupported action: ' + str(op))
    return {'ok': True}


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    try:
        for line in sys.stdin:
            if not line.strip():
                continue
            try:
                result = handle(json.loads(line))
            except Exception as error:
                result = {'error': str(error)}
            sys.stdout.write(json.dumps(result) + '\n')
            sys.stdout.flush()
    finally:
        try:
            handle({'op': 'release'})
        except Exception:
            pass


if __name__ == '__main__':
    main()
