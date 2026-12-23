// Reading a JSON answer while it is still being written (Kea 0.176).
// A structured answer such as { "questions": [ {…}, {…} ] } arrives a few characters at a time. reader(key) hands back
// each object of that array once it is complete, so the first question can be checked and shown before the answer ends.
// Nothing here guesses: an object is returned only when its closing brace has arrived and it parses.

/**
 * A reader for the objects of the array under `key`. push(text): `text` is the whole answer so far; returns the
 * objects completed since the last push, in order ([] when none, or when the text isn't that shape).
 */
function reader(key = 'questions') {
  let pos = -1; // where the next element of the array starts (-1: the array hasn't opened yet)
  let dead = false;
  return {
    push(text) {
      const s = String(text || '');
      const out = [];
      if (dead) return out;
      if (pos < 0) {
        const m = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(s);
        if (!m) return out;
        pos = m.index + m[0].length;
      }
      for (;;) {
        while (pos < s.length && /[\s,]/.test(s[pos])) pos++;
        if (pos >= s.length || s[pos] === ']') return out;
        if (s[pos] !== '{') {
          // (Not an array of objects: left to the whole answer.)
          dead = true;
          return out;
        }
        let depth = 0;
        let inString = false;
        let end = -1;
        for (let i = pos; i < s.length; i++) {
          const ch = s[i];
          if (inString) {
            if (ch === '\\') i++;
            else if (ch === '"') inString = false;
          } else if (ch === '"') inString = true;
          else if (ch === '{' || ch === '[') depth++;
          else if (ch === '}' || ch === ']') {
            depth--;
            if (depth === 0) {
              end = i;
              break;
            }
          }
        }
        if (end < 0) return out;
        try {
          out.push(JSON.parse(s.slice(pos, end + 1)));
        } catch {
          dead = true;
          return out;
        }
        pos = end + 1;
      }
    },
  };
}

/** Where the JSON value starting at s[i] ends (the index of its last character), or -1 while it is still being written. */
function endOf(s, i) {
  const c = s[i];
  if (c === '"') {
    for (let j = i + 1; j < s.length; j++) {
      if (s[j] === '\\') j++;
      else if (s[j] === '"') return j;
    }
    return -1;
  }
  if (c === '{' || c === '[') {
    let depth = 0;
    let inString = false;
    for (let j = i; j < s.length; j++) {
      const ch = s[j];
      if (inString) {
        if (ch === '\\') j++;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === '{' || ch === '[') depth++;
      else if ((ch === '}' || ch === ']') && --depth === 0) return j;
    }
    return -1;
  }
  // (A number, true, false or null is whole only once what follows it has arrived.)
  for (let j = i; j < s.length; j++) if (/[\s,}\]]/.test(s[j])) return j > i ? j - 1 : -1;
  return -1;
}

/**
 * A reader for the fields of the answer's own object ({ "title": …, "intro": …, "ideas": […], … }). push(text): `text`
 * is the whole answer so far; returns { name: value } for the fields completed since the last push ({} when none).
 * (Kea 0.176, the lesson: its title and opening are shown while the rest is still being written, lessonParts.cjs.)
 */
function top() {
  let pos = -1; // where the next field's name starts (-1: the object hasn't opened yet)
  let dead = false;
  return {
    push(text) {
      const s = String(text || '');
      const out = {};
      if (dead) return out;
      if (pos < 0) {
        const at = s.indexOf('{');
        if (at < 0) return out;
        pos = at + 1;
      }
      for (;;) {
        while (pos < s.length && /[\s,]/.test(s[pos])) pos++;
        if (pos >= s.length || s[pos] === '}') return out;
        if (s[pos] !== '"') {
          dead = true;
          return out;
        }
        const k = endOf(s, pos);
        if (k < 0) return out;
        let i = k + 1;
        while (i < s.length && /\s/.test(s[i])) i++;
        if (i >= s.length) return out;
        if (s[i] !== ':') {
          dead = true;
          return out;
        }
        i++;
        while (i < s.length && /\s/.test(s[i])) i++;
        if (i >= s.length) return out;
        const e = endOf(s, i);
        if (e < 0) return out;
        try {
          out[JSON.parse(s.slice(pos, k + 1))] = JSON.parse(s.slice(i, e + 1));
        } catch {
          dead = true;
          return out;
        }
        pos = e + 1;
      }
    },
  };
}

module.exports = { reader, top };
