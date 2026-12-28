import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {validateToolchains} from './run_java_compatibility.mjs';

const write = process.argv[2] === '--write';
assert.deepEqual(process.argv.slice(2),write ? ['--write'] : []);
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),createHash('sha256').update(lock).digest('hex'),[21,25]);
const templates = ('y M MMM MMMM d E EEEE yM yMM yMMM yMMMM Md MMdd MMMd MMMMd MEd MMMEd MMMMEd ' +
  'yMd yMMdd yyMMdd yyyyMMdd yMMMd yMMMMd yMEd yMMMEd yMMMMEd yMMMMEEEEd Gy GyMd GyMMMd GyMMMEd ' +
  'H Hm Hms Hmv Hmsv h hm hms hmv hmsv j jm jms ms Bh Bhm Bhms ' +
  'yMdHm yMdHms yMdhm yMdhms yMdjm yMdjms yMMMdHm yMMMdHms yMMMdhm yMMMdhms ' +
  'yMMMEdHm yMMMEdhm yMMMMdHm yMMMMdhm yMMMMEEEEdHm yMMMMEEEEdhm').split(' ');
const file = 'classes/modern_classlib/jdk/internal/doppio/DoppioFormats.java';
{
  const groups = Array.from({length:3},()=>new Map());
  const index = (group,value) => {
    if (!group.has(value)) group.set(value,group.size);
    return group.get(value);
  };
  let tables = '';
  const array = (type,name,values,width=8) => {
    let out = '  private static final '+type+'[] '+name+' = {\n';
    for (let i=0; i<values.length; i+=width) out += '    '+values.slice(i,i+width).join(', ')+',\n';
    return out+'  };\n';
  };
  for (const {home,feature,id} of marker.toolchains) {
    assert.equal(treeDigest(home),JSON.parse(lock).toolchains.find(t=>t.id === id).treeSha256);
    const data = execFileSync(path.join(home,'bin/java'),['-Xmx768m','-XX:-UsePerfData','-Dfile.encoding=UTF-8',
      'ci/library_probes/LocaleFormatSnapshot.java',...templates],{encoding:'utf8',maxBuffer:32*1024*1024});
    const tags = [], keys = [];
    for (const line of data.trimEnd().split('\n')) {
      const [tag,...fields] = line.split('\t');
      assert.match(tag,/^[a-zA-Z0-9-]+$/);
      tags.push(JSON.stringify(tag));
      assert.equal(fields.length,6);
      for (const [i,field] of fields.entries()) {
        assert.equal(field.split('|').length,i===0 ? templates.length : i<4 ? 26 : 12);
        keys.push(index(groups[i===0 ? 0 : i<4 ? 1 : 2],field));
      }
    }
    console.log(feature,tags.length,'locales');
    // Put each release in its own nested class to keep initializers small.
    tables += '  private static class J'+feature+' {\n'+
      (array('String','TAGS',tags)+array('short','IDS',keys,18)).trimEnd().replace(/^/gm,'  ')+'\n  }\n';
  }
  const source = `// Generated from pinned JDK 21/25 by node ci/locale_formats.mjs --write.
package jdk.internal.doppio;

import java.util.Arrays;
import java.util.Locale;

public final class DoppioFormats {
  private DoppioFormats() {}
${tables}${array('String','TEMPLATES',templates.map(x=>JSON.stringify(x)))}
${groups.map((group,i)=>array('String','DATA'+i,[...group.keys()].map(x=>JSON.stringify(x)),1)).join('')}
  public static String[] values(Locale locale, int field) {
    boolean legacy = "21".equals(System.getProperty("doppio.java.release"));
    String[] tags = legacy ? J21.TAGS : J25.TAGS;
    int i = Arrays.binarySearch(tags,locale.stripExtensions().toLanguageTag());
    if (i < 0) i = Arrays.binarySearch(tags,locale.getLanguage());
    if (i < 0) i = Arrays.binarySearch(tags,"und");
    int key = (legacy ? J21.IDS : J25.IDS)[i*6+field];
    String record = (field == 0 ? DATA0 : field < 4 ? DATA1 : DATA2)[key];
    return record.split("[|]",-1);
  }
  public static String pattern(Locale locale, String template) {
    for (int i = 0; i < TEMPLATES.length; i++)
      if (TEMPLATES[i].equals(template)) return values(locale,0)[i];
    return "";
  }
}
`;
  if (write) fs.writeFileSync(file,source);
  else assert.equal(fs.readFileSync(file,'utf8'),source,'Locale format data drifted');
}
