import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-logging",
  "phase": "java.util",
  "inventory": {
    "UtilLogging": 13
  },
  "only25": [],
  "javaRelease": true,
  "summary": {
    "cells": 6,
    "outcomes": 78
  }
});
