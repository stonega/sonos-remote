import { createMockSpeaker } from './mock-speaker-lib';

const mock = createMockSpeaker(1400);
console.log(`Mock Sonos speaker: ${mock.location}`);
console.log('For a USB-connected Android phone: adb reverse tcp:1400 tcp:1400');
console.log('Then enter 127.0.0.1 in Sonos Remote speaker setup.');
console.log('Test state: GET/POST http://127.0.0.1:1400/_test/state');
console.log('This is a simulated speaker; no physical Sonos is controlled.');
