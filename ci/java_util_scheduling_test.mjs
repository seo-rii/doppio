import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-scheduling",
  "phase": "java.util",
  "inventory": {
    "UtilScheduling": 13
  },
  "only25": [
    "UtilScheduling"
  ],
  "javaRelease": true,
  "summary": {
    "cells": 3,
    "outcomes": 39
  }
});
