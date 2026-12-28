import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-basics",
  "phase": "java.util",
  "inventory": {
    "UtilBasics": 10,
    "UtilScanner": 15,
    "UtilDiscovery": 1
  },
  "only25": [
    "UtilDiscovery"
  ],
  "javaRelease": true,
  "summary": {
    "cells": 15,
    "outcomes": 153
  }
});
