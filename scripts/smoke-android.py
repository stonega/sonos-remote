"""Smoke-test the installed Android app against examples/mock-speaker.ts only.

Run the mock, forward tcp:1400, then run this script on a fresh app install.
No real speaker is controlled. Uses only Python's standard library and adb.
"""
import atexit
import json
import os
import re
import subprocess
import time
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

PACKAGE = 'com.stone.sonosremote'
ADB = ['adb'] + (['-s', os.environ['SONOS_ADB_SERIAL']] if os.environ.get('SONOS_ADB_SERIAL') else [])
ARTIFACTS = Path(__file__).resolve().parents[1] / 'artifacts'
ARTIFACTS.mkdir(exist_ok=True)
driver = None
if os.environ.get('SONOS_UI_DRIVER') == 'uiautomator2':
    import uiautomator2 as u2
    driver = u2.connect(os.environ.get('SONOS_ADB_SERIAL'))
    driver.jsonrpc.setConfigurator({'waitForIdleTimeout': 0, 'waitForSelectorTimeout': 0})
    atexit.register(driver.stop_uiautomator)


def adb(*args):
    return subprocess.check_output(ADB + list(args), text=True, timeout=25)


def tree():
    if driver is not None:
        return ET.fromstring(driver.dump_hierarchy())
    adb('shell', 'uiautomator', 'dump', '/data/local/tmp/sonos-remote-ui.xml')
    return ET.fromstring(adb('exec-out', 'cat', '/data/local/tmp/sonos-remote-ui.xml'))


def find(label, nodes=None):
    for node in (nodes if nodes is not None else tree()).iter('node'):
        if label in (node.get('text'), node.get('content-desc')):
            return node
    return None


def wait_for(check, description, timeout=25):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        value = check()
        if value:
            return value
        time.sleep(0.7)
    raise AssertionError(f'Timed out: {description}')


def bounds(node):
    numbers = list(map(int, re.findall(r'\d+', node.get('bounds', ''))))
    if len(numbers) != 4:
        raise AssertionError('Element has no bounds')
    return numbers


def tap(label):
    activities = adb('shell', 'dumpsys', 'activity', 'activities')
    resumed = re.search(r'topResumedActivity=([^\n]+)', activities)
    if resumed and PACKAGE not in resumed.group(1):
        raise AssertionError('Sonos Remote lost foreground focus; stopping to avoid interacting with another app.')
    node = wait_for(lambda: find(label), label)
    x1, y1, x2, y2 = bounds(node)
    adb('shell', 'input', 'tap', str((x1 + x2) // 2), str((y1 + y2) // 2))


def state(patch=None):
    request = urllib.request.Request('http://127.0.0.1:1400/_test/state',
        data=json.dumps(patch).encode() if patch is not None else None,
        headers={'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=3) as response:
        return json.load(response)


def screen_awake():
    windows = adb('shell', 'dumpsys', 'window', 'windows')
    # Inspect flags only inside this app's actual window.
    for block in re.split(r'(?=  Window #\d+)', windows):
        if re.search(r'Window\{[^\n]*' + re.escape(PACKAGE), block) and 'KEEP_SCREEN_ON' in block:
            return True
    return False


def screenshot(name):
    if os.environ.get('SONOS_SKIP_SCREENSHOTS') == '1':
        return
    path = ARTIFACTS / f'{name}.png'
    with path.open('wb') as file:
        subprocess.run(ADB + ['exec-out', 'screencap', '-p'], stdout=file, check=True, timeout=15)


def launch():
    adb('shell', 'am', 'start', '-n', f'{PACKAGE}/.MainActivity')


state({'playing': False, 'muted': False, 'title': 'Slow mornings', 'volume': 28, 'unavailable': False})
launch()
wait_for(lambda: find('Connect my Sonos'), 'fresh app welcome screen')
screenshot('welcome')
tap('Connect my Sonos')
tap('Speaker IP address')
adb('shell', 'input', 'text', '127.0.0.1')
adb('shell', 'input', 'keyevent', '4')
tap('Connect to speaker')

# The Android 17 local-network prompt may appear after the explicit connect action.
time.sleep(1)
nodes = tree()
for node in nodes.iter('node'):
    if node.get('resource-id', '').endswith('permission_allow_button'):
        assert 'Sonos Remote' in ET.tostring(nodes, encoding='unicode')
        x1, y1, x2, y2 = bounds(node)
        adb('shell', 'input', 'tap', str((x1+x2)//2), str((y1+y2)//2))
        break

wait_for(lambda: find('Slow mornings'), 'mock now-playing screen')
assert not screen_awake(), 'Paused playback must not keep the screen on'
screenshot('player-paused')
tap('Play')
wait_for(lambda: state()['playing'], 'play command')
wait_for(screen_awake, 'playing keeps the screen on')
screenshot('player-playing')
tap('Pause')
wait_for(lambda: not state()['playing'], 'pause command')
wait_for(lambda: not screen_awake(), 'pause releases screen flag')

tap('Mute speaker')
wait_for(lambda: state()['muted'], 'mute command')
wait_for(lambda: find('Unmute speaker'), 'mute state reflected')
tap('Unmute speaker')
wait_for(lambda: not state()['muted'], 'unmute command')
tap('Next track')
wait_for(lambda: find('A new afternoon'), 'next track')

node = wait_for(lambda: find('Speaker volume'), 'volume slider')
x1, y1, x2, y2 = bounds(node)
y = (y1+y2)//2
adb('shell', 'input', 'swipe', str(x1+int((x2-x1)*0.3)), str(y), str(x1+int((x2-x1)*0.7)), str(y), '500')
wait_for(lambda: state()['volume'] > 50, 'volume slider command')

state({'playing': True, 'title': 'External controller'})
wait_for(lambda: find('External controller'), 'external controller state')
wait_for(screen_awake, 'external playback keeps screen on')
adb('shell', 'input', 'keyevent', '3')
time.sleep(1)
# A background window can retain the flag, but it must no longer hold the display awake.
window_state = adb('shell', 'dumpsys', 'window')
hold = re.search(r'mHoldScreenWindow=([^\n]+)', window_state)
if hold:
    assert PACKAGE not in hold.group(1), 'Background app must release display hold'
launch()
wait_for(lambda: find('External controller'), 'resume refresh')
wait_for(screen_awake, 'resume during playback')

if os.environ.get('SONOS_SKIP_SETTINGS') != '1':
    tap('Open settings')
    tap('Keep screen on during playback')
    tap('Close settings')
    wait_for(lambda: not screen_awake(), 'setting disables keep-awake')
    tap('Open settings')
    tap('Keep screen on during playback')
    tap('dark theme')
    screenshot('settings-dark')
    tap('Close settings')
    wait_for(screen_awake, 'setting re-enables keep-awake')
    screenshot('player-dark')

state({'unavailable': True})
wait_for(lambda: find('Retry connection'), 'disconnected state')
wait_for(lambda: not screen_awake(), 'disconnection releases screen flag')
state({'unavailable': False})
tap('Retry connection')
wait_for(screen_awake, 'reconnection restores playing state')
tap('Pause')
wait_for(lambda: not state()['playing'], 'leave mock paused')
print('PASS: playback, volume, mute, external state, reconnect, foreground lifecycle, and screen-awake flags')
print('Settings/theme UI:', 'skipped' if os.environ.get('SONOS_SKIP_SETTINGS') == '1' else 'passed')
