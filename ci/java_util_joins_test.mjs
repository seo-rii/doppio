import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-joins",
  "phase": "java.util",
  "inventory": {
    "UtilJoins": 10,
    "UtilJoinActions": 2
  },
  "only25": [
    "UtilJoinActions"
  ],
  "javaRelease": true,
  "summary": {
    "cells": 9,
    "outcomes": 66
  }
});
