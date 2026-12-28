import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-jar",
  "phase": "java.util",
  "inventory": {
    "UtilArchive": 8
  },
  "only25": [],
  "javaRelease": true,
  "summary": {
    "cells": 6,
    "outcomes": 48
  }
});
