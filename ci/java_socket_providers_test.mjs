import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  name: 'java-socket-providers',
  phase: 'java.socket.providers',
  inventory: {SocketProviders: 5},
  only25: [],
  javaRelease: true,
  summary: {cells: 6, outcomes: 30}
});
