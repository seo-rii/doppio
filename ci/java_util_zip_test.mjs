import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-zip",
  "phase": "java.util",
  "inventory": {
    "UtilBuffers": 12,
    "UtilClosing": 2
  },
  "only25": [
    "UtilClosing"
  ],
  "javaRelease": true,
  "summary": {
    "cells": 9,
    "outcomes": 78
  }
});
