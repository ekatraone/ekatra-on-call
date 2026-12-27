import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const DAY = 24 * 60 * 60 * 1000;

/**
 * What we know about each person, for a day. With a file, it survives a restart,
 * so that a call booked for this evening still happens. Without one, it lives in memory.
 */
export function createStore({ file = '', now = Date.now, log = console } = {}) {
  const maps = {};
  let saved = {};
  if (file) {
    try {
      saved = JSON.parse(readFileSync(file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') log.error(`Could not read the saved calls: ${error.message}`);
    }
  }

  function save() {
    if (!file) return;
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      const all = Object.fromEntries(Object.entries(maps).map(([name, entries]) => [name, [...entries]]));
      // Write next to it first, so that a crash can't leave half a file.
      writeFileSync(`${file}.new`, JSON.stringify(all), { mode: 0o600 });
      renameSync(`${file}.new`, file);
    } catch (error) {
      log.error(`Could not save the calls: ${error.message}`);
    }
  }

  return {
    save,
    /** A Map that forgets each entry a day after it was set. */
    dayMap(name) {
      const entries = (maps[name] = new Map(saved[name] ?? []));
      return {
        set(key, value) {
          for (const [other, { time }] of entries) {
            if (now() - time < DAY) break; // Entries are in order, so the rest are newer.
            entries.delete(other);
          }
          entries.delete(key);
          entries.set(key, { value, time: now() });
          save();
        },
        get(key) {
          const entry = entries.get(key);
          return entry && now() - entry.time < DAY ? entry.value : undefined;
        },
        delete(key) {
          if (entries.delete(key)) save();
        },
        keys: () => [...entries.keys()],
      };
    },
  };
}
