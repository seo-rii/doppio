import {compareLibrary} from './java_library_comparison.mjs';

await compareLibrary({
  "name": "java-util-pools",
  "phase": "java.util",
  "inventory": {
    "UtilPools": 10
  },
  "only25": [],
  "javaRelease": true,
  "summary": {
    "cells": 6,
    "outcomes": 60
  }
});
