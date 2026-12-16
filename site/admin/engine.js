/* Work editor engine.
 *
 * Edits the portfolio's index.html as text, not as a DOM. Every operation
 * splices only the bytes it must and leaves the rest of the page exactly as
 * it was, so a mistake is visible as a small diff instead of a rebuilt page.
 *
 * Works in the browser (window.WorkEngine) and in node (module.exports) so
 * the same code can be tested against the real file.
 */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.WorkEngine = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CARD_RE = /<article\b[^>]*>[\s\S]*?<\/article>/g;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function hasArabic(s) { return /[\u0600-\u06FF]/.test(String(s || '')); }

  // the page stores text with entities (&amp; &nbsp; &#39;); the editor works in
  // real characters and escapes again on the way out, so a caption the user
  // types and the caption the file holds compare as the same text
  var ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
    times: '\u00d7', hellip: '\u2026', mdash: '\u2014', ndash: '\u2013',
    lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
    middot: '\u00b7', bull: '\u2022', deg: '\u00b0', copy: '\u00a9', reg: '\u00ae', trade: '\u2122',
    ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009' };
  function decode(s) {
    return String(s == null ? '' : s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, function (m, e) {
      if (e.charAt(0) === '#') {
        var n = (e.charAt(1) === 'x' || e.charAt(1) === 'X') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return isNaN(n) ? m : String.fromCodePoint(n);
      }
      return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : m;
    });
  }

  // index just past the <div> that starts at `start`
  function matchDiv(html, start) {
    var re = /<div\b|<\/div>/g;
    re.lastIndex = start;
    var depth = 0, m;
    while ((m = re.exec(html))) {
      if (m[0] === '</div>') {
        depth--;
        if (depth === 0) return { open: start, close: m.index, end: m.index + 6 };
      } else depth++;
    }
    throw new Error('unbalanced <div>');
  }

  function gridRange(html) {
    var i = html.indexOf('<div class="grid');
    if (i < 0) throw new Error('no grid found');
    var r = matchDiv(html, i);
    return { start: i, innerStart: html.indexOf('>', i) + 1, innerEnd: r.close, end: r.end };
  }

  function attr(tag, name) {
    var m = new RegExp(name + '="([^"]*)"').exec(tag);
    return m ? m[1] : null;
  }

  function cards(html) {
    var g = gridRange(html);
    var inner = html.slice(g.innerStart, g.innerEnd);
    var out = [], m;
    CARD_RE.lastIndex = 0;
    while ((m = CARD_RE.exec(inner))) {
      var block = m[0];
      var openTag = block.slice(0, block.indexOf('>') + 1);
      var section = attr(openTag, 'data-c');
      if (!section) continue;
      var bm = /<b\b([^>]*)>([\s\S]*?)<\/b>/.exec(block);
      var sm = /<small\b[^>]*>([\s\S]*?)<\/small>/.exec(block);
      var im = /<img\b[^>]*>/.exec(block);
      var src = im ? attr(im[0], 'src') : '';
      var alt = im ? (attr(im[0], 'alt') || '') : '';
      var cls = attr(openTag, 'class') || '';
      out.push({
        index: out.length,
        section: section,
        caption: bm ? decode(bm[2]) : '',
        captionAttrs: bm ? bm[1] : '',
        sub: sm ? decode(sm[1]) : '',
        src: src,
        alt: alt,
        classes: cls,
        aspect: /\bsquare\b/.test(cls) ? 'square' : (/\bwide\b/.test(cls) ? 'wide' : (/\btall\b/.test(cls) ? 'tall' : 'portrait')),
        start: g.innerStart + m.index,
        end: g.innerStart + m.index + block.length,
        html: block
      });
    }
    return out;
  }

  function sections(html) {
    var re = /<button\b[^>]*data-f="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g, out = [], m;
    while ((m = re.exec(html))) {
      if (m[1] === 'all') continue;
      out.push({ id: m[1], label: m[2].replace(/<[^>]*>/g, '').trim() });
    }
    return out;
  }

  function sectionCardImage(html, section) {
    var re = new RegExp('<article\\b[^>]*data-sec="' + section + '"[\\s\\S]*?</article>');
    var m = re.exec(html);
    if (!m) return null;
    var im = /<img\b[^>]*>/.exec(m[0]);
    return im ? attr(im[0], 'src') : null;
  }

  function indentOf(html, pos) {
    var lineStart = html.lastIndexOf('\n', pos - 1) + 1;
    var ws = /^[ \t]*/.exec(html.slice(lineStart, pos))[0];
    return ws;
  }

  function cardMarkup(p) {
    var aspectClass = p.aspect === 'square' ? ' square' : (p.aspect === 'wide' ? ' wide' : (p.aspect === 'tall' ? ' tall' : ''));
    var langAttr = hasArabic(p.caption) ? ' lang="ar"' : '';
    return '<article class="card rv fit' + aspectClass + '" data-c="' + p.section + '">\n' +
      '  <div class="shot"><img class="fit-img" loading="lazy" decoding="async" src="' + esc(p.src) + '" alt="' + esc(p.alt || p.caption) + '"></div>\n' +
      '  <div class="meta"><b' + langAttr + '>' + esc(p.caption) + '</b><small>' + esc(p.sub || '') + '</small></div>\n' +
      '</article>';
  }

  // add a piece at the end of its section's run of cards
  function addPiece(html, p) {
    if (!p || !p.section || !p.src || !p.caption) throw new Error('section, image and caption are required');
    var list = cards(html);
    var mine = list.filter(function (c) { return c.section === p.section; });
    var block = cardMarkup(p);
    if (!mine.length) {
      // section has no cards yet: append a group label and the card before the grid closes
      var g = gridRange(html);
      var indent = indentOf(html, g.innerEnd) || '        ';
      var insert = indent + '<div class="brand-row" data-for="' + p.section + '"><span>' + esc(p.sub || 'Personal work') + '</span></div>\n' +
        indent + block + '\n';
      return html.slice(0, g.innerEnd) + insert + html.slice(g.innerEnd);
    }
    var last = mine[mine.length - 1];
    var indent = indentOf(html, last.start);
    var insert2 = '\n' + indent + block;
    return html.slice(0, last.end) + insert2 + html.slice(last.end);
  }

  function findCard(html, key) {
    var list = cards(html);
    if (!key) return null;
    if (typeof key.index === 'number' && list[key.index] && list[key.index].src === key.src) return list[key.index];
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (key.src === c.src && key.caption === c.caption && key.section === c.section) return c;
    }
    return null;
  }

  function editPiece(html, key, patch) {
    var c = findCard(html, key);
    if (!c) throw new Error('piece not found');
    var block = c.html;
    if (patch.caption !== undefined) {
      block = block.replace(/(<b\b[^>]*>)[\s\S]*?(<\/b>)/, function (_, a, b) {
        var attrs = a;
        if (hasArabic(patch.caption) && !/lang=/.test(attrs)) attrs = attrs.replace(/>$/, ' lang="ar">');
        if (!hasArabic(patch.caption) && /lang="ar"/.test(attrs)) attrs = attrs.replace(' lang="ar"', '');
        // keep the data-en mirror in step, or drop it when the line is not English
        if (/data-en="/.test(attrs)) {
          attrs = hasArabic(patch.caption)
            ? attrs.replace(/ data-en="[^"]*"/, '')
            : attrs.replace(/data-en="[^"]*"/, 'data-en="' + esc(patch.caption).replace(/"/g, '&quot;') + '"');
        }
        return attrs + esc(patch.caption) + b;
      });
    }
    if (patch.sub !== undefined) {
      block = block.replace(/(<small\b[^>]*>)[\s\S]*?(<\/small>)/, function (_, a, b) {
        var attrs = a;
        // the small line carries its own data-en mirror; keep it in step or drop it
        if (/data-en="/.test(attrs)) {
          attrs = hasArabic(patch.sub)
            ? attrs.replace(/ data-en="[^"]*"/, '')
            : attrs.replace(/data-en="[^"]*"/, 'data-en="' + esc(patch.sub).replace(/"/g, '&quot;') + '"');
        }
        return attrs + esc(patch.sub) + b;
      });
    }
    return html.slice(0, c.start) + block + html.slice(c.end);
  }

  function removePiece(html, key) {
    var c = findCard(html, key);
    if (!c) throw new Error('piece not found');
    var start = c.start;
    // take the leading newline and indentation with it so no blank line is left behind
    var lineStart = html.lastIndexOf('\n', start - 1);
    if (lineStart >= 0 && /^[ \t]*$/.test(html.slice(lineStart + 1, start))) start = lineStart;
    return html.slice(0, start) + html.slice(c.end);
  }

  // what changed between two versions of the page: a real line diff (LCS), so
  // two edits in different places read as two edits and not as one huge one
  function diffSummary(before, after) {
    var a = before.split('\n'), b = after.split('\n');
    var n = a.length, m = b.length;
    // trim the common head and tail first: the usual case is one small change
    var head = 0;
    while (head < n && head < m && a[head] === b[head]) head++;
    var tail = 0;
    while (tail < n - head && tail < m - head && a[n - 1 - tail] === b[m - 1 - tail]) tail++;
    var A = a.slice(head, n - tail), B = b.slice(head, m - tail);
    var rows = A.length, cols = B.length;
    var removed = [], added = [], hunks = 0;
    if (rows * cols <= 4000000) {
      var W = cols + 1;
      var dp = new Int32Array((rows + 1) * W);
      for (var i = rows - 1; i >= 0; i--) {
        for (var j = cols - 1; j >= 0; j--) {
          dp[i * W + j] = A[i] === B[j]
            ? dp[(i + 1) * W + j + 1] + 1
            : Math.max(dp[(i + 1) * W + j], dp[i * W + j + 1]);
        }
      }
      var x = 0, y = 0, inHunk = false;
      while (x < rows || y < cols) {
        if (x < rows && y < cols && A[x] === B[y]) {
          if (inHunk) { hunks++; inHunk = false; }
          x++; y++;
        } else {
          inHunk = true;
          if (y < cols && (x >= rows || dp[x * W + y + 1] >= dp[(x + 1) * W + y])) { added.push(B[y]); y++; }
          else if (x < rows) { removed.push(A[x]); x++; }
        }
      }
      if (inHunk) hunks++;
    } else {
      removed = A; added = B; hunks = 1;
    }
    return {
      linesBefore: n,
      linesAfter: m,
      changed: removed.length + added.length,
      hunks: hunks,
      removed: removed,
      added: added,
      atLine: head + 1
    };
  }

  return {
    sections: sections,
    pieces: cards,
    decode: decode,
    sectionCardImage: sectionCardImage,
    addPiece: addPiece,
    editPiece: editPiece,
    removePiece: removePiece,
    findCard: findCard,
    diffSummary: diffSummary,
    cardMarkup: cardMarkup
  };
}));
