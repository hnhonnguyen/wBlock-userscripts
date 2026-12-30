// ==UserScript==
// @name         VietTiny Reader
// @namespace    com.skula.wblock
// @version      0.1.0
// @description  Reads news articles aloud with the on-device VietTiny-TTS Vietnamese voice model.
// @description:vi  Đọc báo bằng giọng nói tiếng Việt VietTiny-TTS chạy ngay trên thiết bị.
// @author       hnhonnguyen
// @match        http://*/*
// @match        https://*/*
// @noframes
// @run-at       document-idle
// @inject-into  content
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      cdn.jsdelivr.net
// @homepageURL  https://github.com/hnhonnguyen/wBlock-userscripts
// @downloadURL  https://raw.githubusercontent.com/hnhonnguyen/wBlock-userscripts/main/packages/viettiny-reader/dist/viettiny-reader.user.js
// @updateURL    https://raw.githubusercontent.com/hnhonnguyen/wBlock-userscripts/main/packages/viettiny-reader/dist/viettiny-reader.meta.js
// ==/UserScript==
(function () {
/*
 * Copyright (c) 2010 Arc90 Inc
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * This code is heavily based on Arc90's readability.js (1.7.1) script
 * available at: http://code.google.com/p/arc90labs-readability
 */

/**
 * Public constructor.
 * @param {HTMLDocument} doc     The document to parse.
 * @param {Object}       options The options object.
 */
function Readability(doc, options) {
  // In some older versions, people passed a URI as the first argument. Cope:
  if (options && options.documentElement) {
    doc = options;
    options = arguments[2];
  } else if (!doc || !doc.documentElement) {
    throw new Error(
      "First argument to Readability constructor should be a document object."
    );
  }
  options = options || {};

  this._doc = doc;
  this._docJSDOMParser = this._doc.firstChild.__JSDOMParser__;
  this._articleTitle = null;
  this._articleByline = null;
  this._articleDir = null;
  this._articleSiteName = null;
  this._attempts = [];
  this._metadata = {};

  // Configurable options
  this._debug = !!options.debug;
  this._maxElemsToParse =
    options.maxElemsToParse || this.DEFAULT_MAX_ELEMS_TO_PARSE;
  this._nbTopCandidates =
    options.nbTopCandidates || this.DEFAULT_N_TOP_CANDIDATES;
  this._charThreshold = options.charThreshold || this.DEFAULT_CHAR_THRESHOLD;
  this._classesToPreserve = this.CLASSES_TO_PRESERVE.concat(
    options.classesToPreserve || []
  );
  this._keepClasses = !!options.keepClasses;
  this._serializer =
    options.serializer ||
    function (el) {
      return el.innerHTML;
    };
  this._disableJSONLD = !!options.disableJSONLD;
  this._allowedVideoRegex = options.allowedVideoRegex || this.REGEXPS.videos;
  this._linkDensityModifier = options.linkDensityModifier || 0;

  // Start with all flags set
  this._flags =
    this.FLAG_STRIP_UNLIKELYS |
    this.FLAG_WEIGHT_CLASSES |
    this.FLAG_CLEAN_CONDITIONALLY;

  // Control whether log messages are sent to the console
  if (this._debug) {
    let logNode = function (node) {
      if (node.nodeType == node.TEXT_NODE) {
        return `${node.nodeName} ("${node.textContent}")`;
      }
      let attrPairs = Array.from(node.attributes || [], function (attr) {
        return `${attr.name}="${attr.value}"`;
      }).join(" ");
      return `<${node.localName} ${attrPairs}>`;
    };
    this.log = function () {
      if (typeof console !== "undefined") {
        let args = Array.from(arguments, arg => {
          if (arg && arg.nodeType == this.ELEMENT_NODE) {
            return logNode(arg);
          }
          return arg;
        });
        args.unshift("Reader: (Readability)");
        // eslint-disable-next-line no-console
        console.log(...args);
      } else if (typeof dump !== "undefined") {
        /* global dump */
        var msg = Array.prototype.map
          .call(arguments, function (x) {
            return x && x.nodeName ? logNode(x) : x;
          })
          .join(" ");
        dump("Reader: (Readability) " + msg + "\n");
      }
    };
  } else {
    this.log = function () {};
  }
}

Readability.prototype = {
  FLAG_STRIP_UNLIKELYS: 0x1,
  FLAG_WEIGHT_CLASSES: 0x2,
  FLAG_CLEAN_CONDITIONALLY: 0x4,

  // https://developer.mozilla.org/en-US/docs/Web/API/Node/nodeType
  ELEMENT_NODE: 1,
  TEXT_NODE: 3,

  // Max number of nodes supported by this parser. Default: 0 (no limit)
  DEFAULT_MAX_ELEMS_TO_PARSE: 0,

  // The number of top candidates to consider when analysing how
  // tight the competition is among candidates.
  DEFAULT_N_TOP_CANDIDATES: 5,

  // Element tags to score by default.
  DEFAULT_TAGS_TO_SCORE: "section,h2,h3,h4,h5,h6,p,td,pre"
    .toUpperCase()
    .split(","),

  // The default number of chars an article must have in order to return a result
  DEFAULT_CHAR_THRESHOLD: 500,

  // All of the regular expressions in use within readability.
  // Defined up here so we don't instantiate them repeatedly in loops.
  REGEXPS: {
    // NOTE: These two regular expressions are duplicated in
    // Readability-readerable.js. Please keep both copies in sync.
    unlikelyCandidates:
      /-ad-|ai2html|banner|breadcrumbs|combx|comment|community|cover-wrap|disqus|extra|footer|gdpr|header|legends|menu|related|remark|replies|rss|shoutbox|sidebar|skyscraper|social|sponsor|supplemental|ad-break|agegate|pagination|pager|popup|yom-remote/i,
    okMaybeItsACandidate: /and|article|body|column|content|main|shadow/i,

    positive:
      /article|body|content|entry|hentry|h-entry|main|page|pagination|post|text|blog|story/i,
    negative:
      /-ad-|hidden|^hid$| hid$| hid |^hid |banner|combx|comment|com-|contact|footer|gdpr|masthead|media|meta|outbrain|promo|related|scroll|share|shoutbox|sidebar|skyscraper|sponsor|shopping|tags|widget/i,
    extraneous:
      /print|archive|comment|discuss|e[\-]?mail|share|reply|all|login|sign|single|utility/i,
    byline: /byline|author|dateline|writtenby|p-author/i,
    replaceFonts: /<(\/?)font[^>]*>/gi,
    normalize: /\s{2,}/g,
    videos:
      /\/\/(www\.)?((dailymotion|youtube|youtube-nocookie|player\.vimeo|v\.qq)\.com|(archive|upload\.wikimedia)\.org|player\.twitch\.tv)/i,
    shareElements: /(\b|_)(share|sharedaddy)(\b|_)/i,
    nextLink: /(next|weiter|continue|>([^\|]|$)|»([^\|]|$))/i,
    prevLink: /(prev|earl|old|new|<|«)/i,
    tokenize: /\W+/g,
    whitespace: /^\s*$/,
    hasContent: /\S$/,
    hashUrl: /^#.+/,
    srcsetUrl: /(\S+)(\s+[\d.]+[xw])?(\s*(?:,|$))/g,
    b64DataUrl: /^data:\s*([^\s;,]+)\s*;\s*base64\s*,/i,
    // Commas as used in Latin, Sindhi, Chinese and various other scripts.
    // see: https://en.wikipedia.org/wiki/Comma#Comma_variants
    commas: /\u002C|\u060C|\uFE50|\uFE10|\uFE11|\u2E41|\u2E34|\u2E32|\uFF0C/g,
    // See: https://schema.org/Article
    jsonLdArticleTypes:
      /^Article|AdvertiserContentArticle|NewsArticle|AnalysisNewsArticle|AskPublicNewsArticle|BackgroundNewsArticle|OpinionNewsArticle|ReportageNewsArticle|ReviewNewsArticle|Report|SatiricalArticle|ScholarlyArticle|MedicalScholarlyArticle|SocialMediaPosting|BlogPosting|LiveBlogPosting|DiscussionForumPosting|TechArticle|APIReference$/,
    // used to see if a node's content matches words commonly used for ad blocks or loading indicators
    adWords:
      /^(ad(vertising|vertisement)?|pub(licité)?|werb(ung)?|广告|Реклама|Anuncio)$/iu,
    loadingWords:
      /^((loading|正在加载|Загрузка|chargement|cargando)(…|\.\.\.)?)$/iu,
  },

  UNLIKELY_ROLES: [
    "menu",
    "menubar",
    "complementary",
    "navigation",
    "alert",
    "alertdialog",
    "dialog",
  ],

  DIV_TO_P_ELEMS: new Set([
    "BLOCKQUOTE",
    "DL",
    "DIV",
    "IMG",
    "OL",
    "P",
    "PRE",
    "TABLE",
    "UL",
  ]),

  ALTER_TO_DIV_EXCEPTIONS: ["DIV", "ARTICLE", "SECTION", "P", "OL", "UL"],

  PRESENTATIONAL_ATTRIBUTES: [
    "align",
    "background",
    "bgcolor",
    "border",
    "cellpadding",
    "cellspacing",
    "frame",
    "hspace",
    "rules",
    "style",
    "valign",
    "vspace",
  ],

  DEPRECATED_SIZE_ATTRIBUTE_ELEMS: ["TABLE", "TH", "TD", "HR", "PRE"],

  // The commented out elements qualify as phrasing content but tend to be
  // removed by readability when put into paragraphs, so we ignore them here.
  PHRASING_ELEMS: [
    // "CANVAS", "IFRAME", "SVG", "VIDEO",
    "ABBR",
    "AUDIO",
    "B",
    "BDO",
    "BR",
    "BUTTON",
    "CITE",
    "CODE",
    "DATA",
    "DATALIST",
    "DFN",
    "EM",
    "EMBED",
    "I",
    "IMG",
    "INPUT",
    "KBD",
    "LABEL",
    "MARK",
    "MATH",
    "METER",
    "NOSCRIPT",
    "OBJECT",
    "OUTPUT",
    "PROGRESS",
    "Q",
    "RUBY",
    "SAMP",
    "SCRIPT",
    "SELECT",
    "SMALL",
    "SPAN",
    "STRONG",
    "SUB",
    "SUP",
    "TEXTAREA",
    "TIME",
    "VAR",
    "WBR",
  ],

  // These are the classes that readability sets itself.
  CLASSES_TO_PRESERVE: ["page"],

  // These are the list of HTML entities that need to be escaped.
  HTML_ESCAPE_MAP: {
    lt: "<",
    gt: ">",
    amp: "&",
    quot: '"',
    apos: "'",
  },

  /**
   * Run any post-process modifications to article content as necessary.
   *
   * @param Element
   * @return void
   **/
  _postProcessContent(articleContent) {
    // Readability cannot open relative uris so we convert them to absolute uris.
    this._fixRelativeUris(articleContent);

    this._simplifyNestedElements(articleContent);

    if (!this._keepClasses) {
      // Remove classes.
      this._cleanClasses(articleContent);
    }
  },

  /**
   * Iterates over a NodeList, calls `filterFn` for each node and removes node
   * if function returned `true`.
   *
   * If function is not passed, removes all the nodes in node list.
   *
   * @param NodeList nodeList The nodes to operate on
   * @param Function filterFn the function to use as a filter
   * @return void
   */
  _removeNodes(nodeList, filterFn) {
    // Avoid ever operating on live node lists.
    if (this._docJSDOMParser && nodeList._isLiveNodeList) {
      throw new Error("Do not pass live node lists to _removeNodes");
    }
    for (var i = nodeList.length - 1; i >= 0; i--) {
      var node = nodeList[i];
      var parentNode = node.parentNode;
      if (parentNode) {
        if (!filterFn || filterFn.call(this, node, i, nodeList)) {
          parentNode.removeChild(node);
        }
      }
    }
  },

  /**
   * Iterates over a NodeList, and calls _setNodeTag for each node.
   *
   * @param NodeList nodeList The nodes to operate on
   * @param String newTagName the new tag name to use
   * @return void
   */
  _replaceNodeTags(nodeList, newTagName) {
    // Avoid ever operating on live node lists.
    if (this._docJSDOMParser && nodeList._isLiveNodeList) {
      throw new Error("Do not pass live node lists to _replaceNodeTags");
    }
    for (const node of nodeList) {
      this._setNodeTag(node, newTagName);
    }
  },

  /**
   * Iterate over a NodeList, which doesn't natively fully implement the Array
   * interface.
   *
   * For convenience, the current object context is applied to the provided
   * iterate function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The iterate function.
   * @return void
   */
  _forEachNode(nodeList, fn) {
    Array.prototype.forEach.call(nodeList, fn, this);
  },

  /**
   * Iterate over a NodeList, and return the first node that passes
   * the supplied test function
   *
   * For convenience, the current object context is applied to the provided
   * test function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The test function.
   * @return void
   */
  _findNode(nodeList, fn) {
    return Array.prototype.find.call(nodeList, fn, this);
  },

  /**
   * Iterate over a NodeList, return true if any of the provided iterate
   * function calls returns true, false otherwise.
   *
   * For convenience, the current object context is applied to the
   * provided iterate function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The iterate function.
   * @return Boolean
   */
  _someNode(nodeList, fn) {
    return Array.prototype.some.call(nodeList, fn, this);
  },

  /**
   * Iterate over a NodeList, return true if all of the provided iterate
   * function calls return true, false otherwise.
   *
   * For convenience, the current object context is applied to the
   * provided iterate function.
   *
   * @param  NodeList nodeList The NodeList.
   * @param  Function fn       The iterate function.
   * @return Boolean
   */
  _everyNode(nodeList, fn) {
    return Array.prototype.every.call(nodeList, fn, this);
  },

  _getAllNodesWithTag(node, tagNames) {
    if (node.querySelectorAll) {
      return node.querySelectorAll(tagNames.join(","));
    }
    return [].concat.apply(
      [],
      tagNames.map(function (tag) {
        var collection = node.getElementsByTagName(tag);
        return Array.isArray(collection) ? collection : Array.from(collection);
      })
    );
  },

  /**
   * Removes the class="" attribute from every element in the given
   * subtree, except those that match CLASSES_TO_PRESERVE and
   * the classesToPreserve array from the options object.
   *
   * @param Element
   * @return void
   */
  _cleanClasses(node) {
    var classesToPreserve = this._classesToPreserve;
    var className = (node.getAttribute("class") || "")
      .split(/\s+/)
      .filter(cls => classesToPreserve.includes(cls))
      .join(" ");

    if (className) {
      node.setAttribute("class", className);
    } else {
      node.removeAttribute("class");
    }

    for (node = node.firstElementChild; node; node = node.nextElementSibling) {
      this._cleanClasses(node);
    }
  },

  /**
   * Tests whether a string is a URL or not.
   *
   * @param {string} str The string to test
   * @return {boolean} true if str is a URL, false if not
   */
  _isUrl(str) {
    try {
      new URL(str);
      return true;
    } catch {
      return false;
    }
  },
  /**
   * Converts each <a> and <img> uri in the given element to an absolute URI,
   * ignoring #ref URIs.
   *
   * @param Element
   * @return void
   */
  _fixRelativeUris(articleContent) {
    var baseURI = this._doc.baseURI;
    var documentURI = this._doc.documentURI;
    function toAbsoluteURI(uri) {
      // Leave hash links alone if the base URI matches the document URI:
      if (baseURI == documentURI && uri.charAt(0) == "#") {
        return uri;
      }

      // Otherwise, resolve against base URI:
      try {
        return new URL(uri, baseURI).href;
      } catch (ex) {
        // Something went wrong, just return the original:
      }
      return uri;
    }

    var links = this._getAllNodesWithTag(articleContent, ["a"]);
    this._forEachNode(links, function (link) {
      var href = link.getAttribute("href");
      if (href) {
        // Remove links with javascript: URIs, since
        // they won't work after scripts have been removed from the page.
        if (href.indexOf("javascript:") === 0) {
          // if the link only contains simple text content, it can be converted to a text node
          if (
            link.childNodes.length === 1 &&
            link.childNodes[0].nodeType === this.TEXT_NODE
          ) {
            var text = this._doc.createTextNode(link.textContent);
            link.parentNode.replaceChild(text, link);
          } else {
            // if the link has multiple children, they should all be preserved
            var container = this._doc.createElement("span");
            while (link.firstChild) {
              container.appendChild(link.firstChild);
            }
            link.parentNode.replaceChild(container, link);
          }
        } else {
          link.setAttribute("href", toAbsoluteURI(href));
        }
      }
    });

    var medias = this._getAllNodesWithTag(articleContent, [
      "img",
      "picture",
      "figure",
      "video",
      "audio",
      "source",
    ]);

    this._forEachNode(medias, function (media) {
      var src = media.getAttribute("src");
      var poster = media.getAttribute("poster");
      var srcset = media.getAttribute("srcset");

      if (src) {
        media.setAttribute("src", toAbsoluteURI(src));
      }

      if (poster) {
        media.setAttribute("poster", toAbsoluteURI(poster));
      }

      if (srcset) {
        var newSrcset = srcset.replace(
          this.REGEXPS.srcsetUrl,
          function (_, p1, p2, p3) {
            return toAbsoluteURI(p1) + (p2 || "") + p3;
          }
        );

        media.setAttribute("srcset", newSrcset);
      }
    });
  },

  _simplifyNestedElements(articleContent) {
    var node = articleContent;

    while (node) {
      if (
        node.parentNode &&
        ["DIV", "SECTION"].includes(node.tagName) &&
        !(node.id && node.id.startsWith("readability"))
      ) {
        if (this._isElementWithoutContent(node)) {
          node = this._removeAndGetNext(node);
          continue;
        } else if (
          this._hasSingleTagInsideElement(node, "DIV") ||
          this._hasSingleTagInsideElement(node, "SECTION")
        ) {
          var child = node.children[0];
          for (var i = 0; i < node.attributes.length; i++) {
            child.setAttributeNode(node.attributes[i].cloneNode());
          }
          node.parentNode.replaceChild(child, node);
          node = child;
          continue;
        }
      }

      node = this._getNextNode(node);
    }
  },

  /**
   * Get the article title as an H1.
   *
   * @return string
   **/
  _getArticleTitle() {
    var doc = this._doc;
    var curTitle = "";
    var origTitle = "";

    try {
      curTitle = origTitle = doc.title.trim();

      // If they had an element with id "title" in their HTML
      if (typeof curTitle !== "string") {
        curTitle = origTitle = this._getInnerText(
          doc.getElementsByTagName("title")[0]
        );
      }
    } catch (e) {
      /* ignore exceptions setting the title. */
    }

    var titleHadHierarchicalSeparators = false;
    function wordCount(str) {
      return str.split(/\s+/).length;
    }

    // If there's a separator in the title, first remove the final part
    if (/ [\|\-\\\/>»] /.test(curTitle)) {
      titleHadHierarchicalSeparators = / [\\\/>»] /.test(curTitle);
      let allSeparators = Array.from(origTitle.matchAll(/ [\|\-\\\/>»] /gi));
      curTitle = origTitle.substring(0, allSeparators.pop().index);

      // If the resulting title is too short, remove the first part instead:
      if (wordCount(curTitle) < 3) {
        curTitle = origTitle.replace(/^[^\|\-\\\/>»]*[\|\-\\\/>»]/gi, "");
      }
    } else if (curTitle.includes(": ")) {
      // Check if we have an heading containing this exact string, so we
      // could assume it's the full title.
      var headings = this._getAllNodesWithTag(doc, ["h1", "h2"]);
      var trimmedTitle = curTitle.trim();
      var match = this._someNode(headings, function (heading) {
        return heading.textContent.trim() === trimmedTitle;
      });

      // If we don't, let's extract the title out of the original title string.
      if (!match) {
        curTitle = origTitle.substring(origTitle.lastIndexOf(":") + 1);

        // If the title is now too short, try the first colon instead:
        if (wordCount(curTitle) < 3) {
          curTitle = origTitle.substring(origTitle.indexOf(":") + 1);
          // But if we have too many words before the colon there's something weird
          // with the titles and the H tags so let's just use the original title instead
        } else if (wordCount(origTitle.substr(0, origTitle.indexOf(":"))) > 5) {
          curTitle = origTitle;
        }
      }
    } else if (curTitle.length > 150 || curTitle.length < 15) {
      var hOnes = doc.getElementsByTagName("h1");

      if (hOnes.length === 1) {
        curTitle = this._getInnerText(hOnes[0]);
      }
    }

    curTitle = curTitle.trim().replace(this.REGEXPS.normalize, " ");
    // If we now have 4 words or fewer as our title, and either no
    // 'hierarchical' separators (\, /, > or ») were found in the original
    // title or we decreased the number of words by more than 1 word, use
    // the original title.
    var curTitleWordCount = wordCount(curTitle);
    if (
      curTitleWordCount <= 4 &&
      (!titleHadHierarchicalSeparators ||
        curTitleWordCount !=
          wordCount(origTitle.replace(/[\|\-\\\/>»]+/g, "")) - 1)
    ) {
      curTitle = origTitle;
    }

    return curTitle;
  },

  /**
   * Prepare the HTML document for readability to scrape it.
   * This includes things like stripping javascript, CSS, and handling terrible markup.
   *
   * @return void
   **/
  _prepDocument() {
    var doc = this._doc;

    // Remove all style tags in head
    this._removeNodes(this._getAllNodesWithTag(doc, ["style"]));

    if (doc.body) {
      this._replaceBrs(doc.body);
    }

    this._replaceNodeTags(this._getAllNodesWithTag(doc, ["font"]), "SPAN");
  },

  /**
   * Finds the next node, starting from the given node, and ignoring
   * whitespace in between. If the given node is an element, the same node is
   * returned.
   */
  _nextNode(node) {
    var next = node;
    while (
      next &&
      next.nodeType != this.ELEMENT_NODE &&
      this.REGEXPS.whitespace.test(next.textContent)
    ) {
      next = next.nextSibling;
    }
    return next;
  },

  /**
   * Replaces 2 or more successive <br> elements with a single <p>.
   * Whitespace between <br> elements are ignored. For example:
   *   <div>foo<br>bar<br> <br><br>abc</div>
   * will become:
   *   <div>foo<br>bar<p>abc</p></div>
   */
  _replaceBrs(elem) {
    this._forEachNode(this._getAllNodesWithTag(elem, ["br"]), function (br) {
      var next = br.nextSibling;

      // Whether 2 or more <br> elements have been found and replaced with a
      // <p> block.
      var replaced = false;

      // If we find a <br> chain, remove the <br>s until we hit another node
      // or non-whitespace. This leaves behind the first <br> in the chain
      // (which will be replaced with a <p> later).
      while ((next = this._nextNode(next)) && next.tagName == "BR") {
        replaced = true;
        var brSibling = next.nextSibling;
        next.remove();
        next = brSibling;
      }

      // If we removed a <br> chain, replace the remaining <br> with a <p>. Add
      // all sibling nodes as children of the <p> until we hit another <br>
      // chain.
      if (replaced) {
        var p = this._doc.createElement("p");
        br.parentNode.replaceChild(p, br);

        next = p.nextSibling;
        while (next) {
          // If we've hit another <br><br>, we're done adding children to this <p>.
          if (next.tagName == "BR") {
            var nextElem = this._nextNode(next.nextSibling);
            if (nextElem && nextElem.tagName == "BR") {
              break;
            }
          }

          if (!this._isPhrasingContent(next)) {
            break;
          }

          // Otherwise, make this node a child of the new <p>.
          var sibling = next.nextSibling;
          p.appendChild(next);
          next = sibling;
        }

        while (p.lastChild && this._isWhitespace(p.lastChild)) {
          p.lastChild.remove();
        }

        if (p.parentNode.tagName === "P") {
          this._setNodeTag(p.parentNode, "DIV");
        }
      }
    });
  },

  _setNodeTag(node, tag) {
    this.log("_setNodeTag", node, tag);
    if (this._docJSDOMParser) {
      node.localName = tag.toLowerCase();
      node.tagName = tag.toUpperCase();
      return node;
    }

    var replacement = node.ownerDocument.createElement(tag);
    while (node.firstChild) {
      replacement.appendChild(node.firstChild);
    }
    node.parentNode.replaceChild(replacement, node);
    if (node.readability) {
      replacement.readability = node.readability;
    }

    for (var i = 0; i < node.attributes.length; i++) {
      replacement.setAttributeNode(node.attributes[i].cloneNode());
    }
    return replacement;
  },

  /**
   * Prepare the article node for display. Clean out any inline styles,
   * iframes, forms, strip extraneous <p> tags, etc.
   *
   * @param Element
   * @return void
   **/
  _prepArticle(articleContent) {
    this._cleanStyles(articleContent);

    // Check for data tables before we continue, to avoid removing items in
    // those tables, which will often be isolated even though they're
    // visually linked to other content-ful elements (text, images, etc.).
    this._markDataTables(articleContent);

    this._fixLazyImages(articleContent);

    // Clean out junk from the article content
    this._cleanConditionally(articleContent, "form");
    this._cleanConditionally(articleContent, "fieldset");
    this._clean(articleContent, "object");
    this._clean(articleContent, "embed");
    this._clean(articleContent, "footer");
    this._clean(articleContent, "link");
    this._clean(articleContent, "aside");

    // Clean out elements with little content that have "share" in their id/class combinations from final top candidates,
    // which means we don't remove the top candidates even they have "share".

    var shareElementThreshold = this.DEFAULT_CHAR_THRESHOLD;

    this._forEachNode(articleContent.children, function (topCandidate) {
      this._cleanMatchedNodes(topCandidate, function (node, matchString) {
        return (
          this.REGEXPS.shareElements.test(matchString) &&
          node.textContent.length < shareElementThreshold
        );
      });
    });

    this._clean(articleContent, "iframe");
    this._clean(articleContent, "input");
    this._clean(articleContent, "textarea");
    this._clean(articleContent, "select");
    this._clean(articleContent, "button");
    this._cleanHeaders(articleContent);

    // Do these last as the previous stuff may have removed junk
    // that will affect these
    this._cleanConditionally(articleContent, "table");
    this._cleanConditionally(articleContent, "ul");
    this._cleanConditionally(articleContent, "div");

    // replace H1 with H2 as H1 should be only title that is displayed separately
    this._replaceNodeTags(
      this._getAllNodesWithTag(articleContent, ["h1"]),
      "h2"
    );

    // Remove extra paragraphs
    this._removeNodes(
      this._getAllNodesWithTag(articleContent, ["p"]),
      function (paragraph) {
        // At this point, nasty iframes have been removed; only embedded video
        // ones remain.
        var contentElementCount = this._getAllNodesWithTag(paragraph, [
          "img",
          "embed",
          "object",
          "iframe",
        ]).length;
        return (
          contentElementCount === 0 && !this._getInnerText(paragraph, false)
        );
      }
    );

    this._forEachNode(
      this._getAllNodesWithTag(articleContent, ["br"]),
      function (br) {
        var next = this._nextNode(br.nextSibling);
        if (next && next.tagName == "P") {
          br.remove();
        }
      }
    );

    // Remove single-cell tables
    this._forEachNode(
      this._getAllNodesWithTag(articleContent, ["table"]),
      function (table) {
        var tbody = this._hasSingleTagInsideElement(table, "TBODY")
          ? table.firstElementChild
          : table;
        if (this._hasSingleTagInsideElement(tbody, "TR")) {
          var row = tbody.firstElementChild;
          if (this._hasSingleTagInsideElement(row, "TD")) {
            var cell = row.firstElementChild;
            cell = this._setNodeTag(
              cell,
              this._everyNode(cell.childNodes, this._isPhrasingContent)
                ? "P"
                : "DIV"
            );
            table.parentNode.replaceChild(cell, table);
          }
        }
      }
    );
  },

  /**
   * Initialize a node with the readability object. Also checks the
   * className/id for special names to add to its score.
   *
   * @param Element
   * @return void
   **/
  _initializeNode(node) {
    node.readability = { contentScore: 0 };

    switch (node.tagName) {
      case "DIV":
        node.readability.contentScore += 5;
        break;

      case "PRE":
      case "TD":
      case "BLOCKQUOTE":
        node.readability.contentScore += 3;
        break;

      case "ADDRESS":
      case "OL":
      case "UL":
      case "DL":
      case "DD":
      case "DT":
      case "LI":
      case "FORM":
        node.readability.contentScore -= 3;
        break;

      case "H1":
      case "H2":
      case "H3":
      case "H4":
      case "H5":
      case "H6":
      case "TH":
        node.readability.contentScore -= 5;
        break;
    }

    node.readability.contentScore += this._getClassWeight(node);
  },

  _removeAndGetNext(node) {
    var nextNode = this._getNextNode(node, true);
    node.remove();
    return nextNode;
  },

  /**
   * Traverse the DOM from node to node, starting at the node passed in.
   * Pass true for the second parameter to indicate this node itself
   * (and its kids) are going away, and we want the next node over.
   *
   * Calling this in a loop will traverse the DOM depth-first.
   *
   * @param {Element} node
   * @param {boolean} ignoreSelfAndKids
   * @return {Element}
   */
  _getNextNode(node, ignoreSelfAndKids) {
    // First check for kids if those aren't being ignored
    if (!ignoreSelfAndKids && node.firstElementChild) {
      return node.firstElementChild;
    }
    // Then for siblings...
    if (node.nextElementSibling) {
      return node.nextElementSibling;
    }
    // And finally, move up the parent chain *and* find a sibling
    // (because this is depth-first traversal, we will have already
    // seen the parent nodes themselves).
    do {
      node = node.parentNode;
    } while (node && !node.nextElementSibling);
    return node && node.nextElementSibling;
  },

  // compares second text to first one
  // 1 = same text, 0 = completely different text
  // works the way that it splits both texts into words and then finds words that are unique in second text
  // the result is given by the lower length of unique parts
  _textSimilarity(textA, textB) {
    var tokensA = textA
      .toLowerCase()
      .split(this.REGEXPS.tokenize)
      .filter(Boolean);
    var tokensB = textB
      .toLowerCase()
      .split(this.REGEXPS.tokenize)
      .filter(Boolean);
    if (!tokensA.length || !tokensB.length) {
      return 0;
    }
    var uniqTokensB = tokensB.filter(token => !tokensA.includes(token));
    var distanceB = uniqTokensB.join(" ").length / tokensB.join(" ").length;
    return 1 - distanceB;
  },

  /**
   * Checks whether an element node contains a valid byline
   *
   * @param node {Element}
   * @param matchString {string}
   * @return boolean
   */
  _isValidByline(node, matchString) {
    var rel = node.getAttribute("rel");
    var itemprop = node.getAttribute("itemprop");
    var bylineLength = node.textContent.trim().length;

    return (
      (rel === "author" ||
        (itemprop && itemprop.includes("author")) ||
        this.REGEXPS.byline.test(matchString)) &&
      !!bylineLength &&
      bylineLength < 100
    );
  },

  _getNodeAncestors(node, maxDepth) {
    maxDepth = maxDepth || 0;
    var i = 0,
      ancestors = [];
    while (node.parentNode) {
      ancestors.push(node.parentNode);
      if (maxDepth && ++i === maxDepth) {
        break;
      }
      node = node.parentNode;
    }
    return ancestors;
  },

  /***
   * grabArticle - Using a variety of metrics (content score, classname, element types), find the content that is
   *         most likely to be the stuff a user wants to read. Then return it wrapped up in a div.
   *
   * @param page a document to run upon. Needs to be a full document, complete with body.
   * @return Element
   **/
  /* eslint-disable-next-line complexity */
  _grabArticle(page) {
    this.log("**** grabArticle ****");
    var doc = this._doc;
    var isPaging = page !== null;
    page = page ? page : this._doc.body;

    // We can't grab an article if we don't have a page!
    if (!page) {
      this.log("No body found in document. Abort.");
      return null;
    }

    var pageCacheHtml = page.innerHTML;

    while (true) {
      this.log("Starting grabArticle loop");
      var stripUnlikelyCandidates = this._flagIsActive(
        this.FLAG_STRIP_UNLIKELYS
      );

      // First, node prepping. Trash nodes that look cruddy (like ones with the
      // class name "comment", etc), and turn divs into P tags where they have been
      // used inappropriately (as in, where they contain no other block level elements.)
      var elementsToScore = [];
      var node = this._doc.documentElement;

      let shouldRemoveTitleHeader = true;

      while (node) {
        if (node.tagName === "HTML") {
          this._articleLang = node.getAttribute("lang");
        }

        var matchString = node.className + " " + node.id;

        if (!this._isProbablyVisible(node)) {
          this.log("Removing hidden node - " + matchString);
          node = this._removeAndGetNext(node);
          continue;
        }

        // User is not able to see elements applied with both "aria-modal = true" and "role = dialog"
        if (
          node.getAttribute("aria-modal") == "true" &&
          node.getAttribute("role") == "dialog"
        ) {
          node = this._removeAndGetNext(node);
          continue;
        }

        // If we don't have a byline yet check to see if this node is a byline; if it is store the byline and remove the node.
        if (
          !this._articleByline &&
          !this._metadata.byline &&
          this._isValidByline(node, matchString)
        ) {
          // Find child node matching [itemprop="name"] and use that if it exists for a more accurate author name byline
          var endOfSearchMarkerNode = this._getNextNode(node, true);
          var next = this._getNextNode(node);
          var itemPropNameNode = null;
          while (next && next != endOfSearchMarkerNode) {
            var itemprop = next.getAttribute("itemprop");
            if (itemprop && itemprop.includes("name")) {
              itemPropNameNode = next;
              break;
            } else {
              next = this._getNextNode(next);
            }
          }
          this._articleByline = (itemPropNameNode ?? node).textContent.trim();
          node = this._removeAndGetNext(node);
          continue;
        }

        if (shouldRemoveTitleHeader && this._headerDuplicatesTitle(node)) {
          this.log(
            "Removing header: ",
            node.textContent.trim(),
            this._articleTitle.trim()
          );
          shouldRemoveTitleHeader = false;
          node = this._removeAndGetNext(node);
          continue;
        }

        // Remove unlikely candidates
        if (stripUnlikelyCandidates) {
          if (
            this.REGEXPS.unlikelyCandidates.test(matchString) &&
            !this.REGEXPS.okMaybeItsACandidate.test(matchString) &&
            !this._hasAncestorTag(node, "table") &&
            !this._hasAncestorTag(node, "code") &&
            node.tagName !== "BODY" &&
            node.tagName !== "A"
          ) {
            this.log("Removing unlikely candidate - " + matchString);
            node = this._removeAndGetNext(node);
            continue;
          }

          if (this.UNLIKELY_ROLES.includes(node.getAttribute("role"))) {
            this.log(
              "Removing content with role " +
                node.getAttribute("role") +
                " - " +
                matchString
            );
            node = this._removeAndGetNext(node);
            continue;
          }
        }

        // Remove DIV, SECTION, and HEADER nodes without any content(e.g. text, image, video, or iframe).
        if (
          (node.tagName === "DIV" ||
            node.tagName === "SECTION" ||
            node.tagName === "HEADER" ||
            node.tagName === "H1" ||
            node.tagName === "H2" ||
            node.tagName === "H3" ||
            node.tagName === "H4" ||
            node.tagName === "H5" ||
            node.tagName === "H6") &&
          this._isElementWithoutContent(node)
        ) {
          node = this._removeAndGetNext(node);
          continue;
        }

        if (this.DEFAULT_TAGS_TO_SCORE.includes(node.tagName)) {
          elementsToScore.push(node);
        }

        // Turn all divs that don't have children block level elements into p's
        if (node.tagName === "DIV") {
          // Put phrasing content into paragraphs.
          var p = null;
          var childNode = node.firstChild;
          while (childNode) {
            var nextSibling = childNode.nextSibling;
            if (this._isPhrasingContent(childNode)) {
              if (p !== null) {
                p.appendChild(childNode);
              } else if (!this._isWhitespace(childNode)) {
                p = doc.createElement("p");
                node.replaceChild(p, childNode);
                p.appendChild(childNode);
              }
            } else if (p !== null) {
              while (p.lastChild && this._isWhitespace(p.lastChild)) {
                p.lastChild.remove();
              }
              p = null;
            }
            childNode = nextSibling;
          }

          // Sites like http://mobile.slate.com encloses each paragraph with a DIV
          // element. DIVs with only a P element inside and no text content can be
          // safely converted into plain P elements to avoid confusing the scoring
          // algorithm with DIVs with are, in practice, paragraphs.
          if (
            this._hasSingleTagInsideElement(node, "P") &&
            this._getLinkDensity(node) < 0.25
          ) {
            var newNode = node.children[0];
            node.parentNode.replaceChild(newNode, node);
            node = newNode;
            elementsToScore.push(node);
          } else if (!this._hasChildBlockElement(node)) {
            node = this._setNodeTag(node, "P");
            elementsToScore.push(node);
          }
        }
        node = this._getNextNode(node);
      }

      /**
       * Loop through all paragraphs, and assign a score to them based on how content-y they look.
       * Then add their score to their parent node.
       *
       * A score is determined by things like number of commas, class names, etc. Maybe eventually link density.
       **/
      var candidates = [];
      this._forEachNode(elementsToScore, function (elementToScore) {
        if (
          !elementToScore.parentNode ||
          typeof elementToScore.parentNode.tagName === "undefined"
        ) {
          return;
        }

        // If this paragraph is less than 25 characters, don't even count it.
        var innerText = this._getInnerText(elementToScore);
        if (innerText.length < 25) {
          return;
        }

        // Exclude nodes with no ancestor.
        var ancestors = this._getNodeAncestors(elementToScore, 5);
        if (ancestors.length === 0) {
          return;
        }

        var contentScore = 0;

        // Add a point for the paragraph itself as a base.
        contentScore += 1;

        // Add points for any commas within this paragraph.
        contentScore += innerText.split(this.REGEXPS.commas).length;

        // For every 100 characters in this paragraph, add another point. Up to 3 points.
        contentScore += Math.min(Math.floor(innerText.length / 100), 3);

        // Initialize and score ancestors.
        this._forEachNode(ancestors, function (ancestor, level) {
          if (
            !ancestor.tagName ||
            !ancestor.parentNode ||
            typeof ancestor.parentNode.tagName === "undefined"
          ) {
            return;
          }

          if (typeof ancestor.readability === "undefined") {
            this._initializeNode(ancestor);
            candidates.push(ancestor);
          }

          // Node score divider:
          // - parent:             1 (no division)
          // - grandparent:        2
          // - great grandparent+: ancestor level * 3
          if (level === 0) {
            var scoreDivider = 1;
          } else if (level === 1) {
            scoreDivider = 2;
          } else {
            scoreDivider = level * 3;
          }
          ancestor.readability.contentScore += contentScore / scoreDivider;
        });
      });

      // After we've calculated scores, loop through all of the possible
      // candidate nodes we found and find the one with the highest score.
      var topCandidates = [];
      for (var c = 0, cl = candidates.length; c < cl; c += 1) {
        var candidate = candidates[c];

        // Scale the final candidates score based on link density. Good content
        // should have a relatively small link density (5% or less) and be mostly
        // unaffected by this operation.
        var candidateScore =
          candidate.readability.contentScore *
          (1 - this._getLinkDensity(candidate));
        candidate.readability.contentScore = candidateScore;

        this.log("Candidate:", candidate, "with score " + candidateScore);

        for (var t = 0; t < this._nbTopCandidates; t++) {
          var aTopCandidate = topCandidates[t];

          if (
            !aTopCandidate ||
            candidateScore > aTopCandidate.readability.contentScore
          ) {
            topCandidates.splice(t, 0, candidate);
            if (topCandidates.length > this._nbTopCandidates) {
              topCandidates.pop();
            }
            break;
          }
        }
      }

      var topCandidate = topCandidates[0] || null;
      var neededToCreateTopCandidate = false;
      var parentOfTopCandidate;

      // If we still have no top candidate, just use the body as a last resort.
      // We also have to copy the body node so it is something we can modify.
      if (topCandidate === null || topCandidate.tagName === "BODY") {
        // Move all of the page's children into topCandidate
        topCandidate = doc.createElement("DIV");
        neededToCreateTopCandidate = true;
        // Move everything (not just elements, also text nodes etc.) into the container
        // so we even include text directly in the body:
        while (page.firstChild) {
          this.log("Moving child out:", page.firstChild);
          topCandidate.appendChild(page.firstChild);
        }

        page.appendChild(topCandidate);

        this._initializeNode(topCandidate);
      } else if (topCandidate) {
        // Find a better top candidate node if it contains (at least three) nodes which belong to `topCandidates` array
        // and whose scores are quite closed with current `topCandidate` node.
        var alternativeCandidateAncestors = [];
        for (var i = 1; i < topCandidates.length; i++) {
          if (
            topCandidates[i].readability.contentScore /
              topCandidate.readability.contentScore >=
            0.75
          ) {
            alternativeCandidateAncestors.push(
              this._getNodeAncestors(topCandidates[i])
            );
          }
        }
        var MINIMUM_TOPCANDIDATES = 3;
        if (alternativeCandidateAncestors.length >= MINIMUM_TOPCANDIDATES) {
          parentOfTopCandidate = topCandidate.parentNode;
          while (parentOfTopCandidate.tagName !== "BODY") {
            var listsContainingThisAncestor = 0;
            for (
              var ancestorIndex = 0;
              ancestorIndex < alternativeCandidateAncestors.length &&
              listsContainingThisAncestor < MINIMUM_TOPCANDIDATES;
              ancestorIndex++
            ) {
              listsContainingThisAncestor += Number(
                alternativeCandidateAncestors[ancestorIndex].includes(
                  parentOfTopCandidate
                )
              );
            }
            if (listsContainingThisAncestor >= MINIMUM_TOPCANDIDATES) {
              topCandidate = parentOfTopCandidate;
              break;
            }
            parentOfTopCandidate = parentOfTopCandidate.parentNode;
          }
        }
        if (!topCandidate.readability) {
          this._initializeNode(topCandidate);
        }

        // Because of our bonus system, parents of candidates might have scores
        // themselves. They get half of the node. There won't be nodes with higher
        // scores than our topCandidate, but if we see the score going *up* in the first
        // few steps up the tree, that's a decent sign that there might be more content
        // lurking in other places that we want to unify in. The sibling stuff
        // below does some of that - but only if we've looked high enough up the DOM
        // tree.
        parentOfTopCandidate = topCandidate.parentNode;
        var lastScore = topCandidate.readability.contentScore;
        // The scores shouldn't get too low.
        var scoreThreshold = lastScore / 3;
        while (parentOfTopCandidate.tagName !== "BODY") {
          if (!parentOfTopCandidate.readability) {
            parentOfTopCandidate = parentOfTopCandidate.parentNode;
            continue;
          }
          var parentScore = parentOfTopCandidate.readability.contentScore;
          if (parentScore < scoreThreshold) {
            break;
          }
          if (parentScore > lastScore) {
            // Alright! We found a better parent to use.
            topCandidate = parentOfTopCandidate;
            break;
          }
          lastScore = parentOfTopCandidate.readability.contentScore;
          parentOfTopCandidate = parentOfTopCandidate.parentNode;
        }

        // If the top candidate is the only child, use parent instead. This will help sibling
        // joining logic when adjacent content is actually located in parent's sibling node.
        parentOfTopCandidate = topCandidate.parentNode;
        while (
          parentOfTopCandidate.tagName != "BODY" &&
          parentOfTopCandidate.children.length == 1
        ) {
          topCandidate = parentOfTopCandidate;
          parentOfTopCandidate = topCandidate.parentNode;
        }
        if (!topCandidate.readability) {
          this._initializeNode(topCandidate);
        }
      }

      // Now that we have the top candidate, look through its siblings for content
      // that might also be related. Things like preambles, content split by ads
      // that we removed, etc.
      var articleContent = doc.createElement("DIV");
      if (isPaging) {
        articleContent.id = "readability-content";
      }

      var siblingScoreThreshold = Math.max(
        10,
        topCandidate.readability.contentScore * 0.2
      );
      // Keep potential top candidate's parent node to try to get text direction of it later.
      parentOfTopCandidate = topCandidate.parentNode;
      var siblings = parentOfTopCandidate.children;

      for (var s = 0, sl = siblings.length; s < sl; s++) {
        var sibling = siblings[s];
        var append = false;

        this.log(
          "Looking at sibling node:",
          sibling,
          sibling.readability
            ? "with score " + sibling.readability.contentScore
            : ""
        );
        this.log(
          "Sibling has score",
          sibling.readability ? sibling.readability.contentScore : "Unknown"
        );

        if (sibling === topCandidate) {
          append = true;
        } else {
          var contentBonus = 0;

          // Give a bonus if sibling nodes and top candidates have the example same classname
          if (
            sibling.className === topCandidate.className &&
            topCandidate.className !== ""
          ) {
            contentBonus += topCandidate.readability.contentScore * 0.2;
          }

          if (
            sibling.readability &&
            sibling.readability.contentScore + contentBonus >=
              siblingScoreThreshold
          ) {
            append = true;
          } else if (sibling.nodeName === "P") {
            var linkDensity = this._getLinkDensity(sibling);
            var nodeContent = this._getInnerText(sibling);
            var nodeLength = nodeContent.length;

            if (nodeLength > 80 && linkDensity < 0.25) {
              append = true;
            } else if (
              nodeLength < 80 &&
              nodeLength > 0 &&
              linkDensity === 0 &&
              nodeContent.search(/\.( |$)/) !== -1
            ) {
              append = true;
            }
          }
        }

        if (append) {
          this.log("Appending node:", sibling);

          if (!this.ALTER_TO_DIV_EXCEPTIONS.includes(sibling.nodeName)) {
            // We have a node that isn't a common block level element, like a form or td tag.
            // Turn it into a div so it doesn't get filtered out later by accident.
            this.log("Altering sibling:", sibling, "to div.");

            sibling = this._setNodeTag(sibling, "DIV");
          }

          articleContent.appendChild(sibling);
          // Fetch children again to make it compatible
          // with DOM parsers without live collection support.
          siblings = parentOfTopCandidate.children;
          // siblings is a reference to the children array, and
          // sibling is removed from the array when we call appendChild().
          // As a result, we must revisit this index since the nodes
          // have been shifted.
          s -= 1;
          sl -= 1;
        }
      }

      if (this._debug) {
        this.log("Article content pre-prep: " + articleContent.innerHTML);
      }
      // So we have all of the content that we need. Now we clean it up for presentation.
      this._prepArticle(articleContent);
      if (this._debug) {
        this.log("Article content post-prep: " + articleContent.innerHTML);
      }

      if (neededToCreateTopCandidate) {
        // We already created a fake div thing, and there wouldn't have been any siblings left
        // for the previous loop, so there's no point trying to create a new div, and then
        // move all the children over. Just assign IDs and class names here. No need to append
        // because that already happened anyway.
        topCandidate.id = "readability-page-1";
        topCandidate.className = "page";
      } else {
        var div = doc.createElement("DIV");
        div.id = "readability-page-1";
        div.className = "page";
        while (articleContent.firstChild) {
          div.appendChild(articleContent.firstChild);
        }
        articleContent.appendChild(div);
      }

      if (this._debug) {
        this.log("Article content after paging: " + articleContent.innerHTML);
      }

      var parseSuccessful = true;

      // Now that we've gone through the full algorithm, check to see if
      // we got any meaningful content. If we didn't, we may need to re-run
      // grabArticle with different flags set. This gives us a higher likelihood of
      // finding the content, and the sieve approach gives us a higher likelihood of
      // finding the -right- content.
      var textLength = this._getInnerText(articleContent, true).length;
      if (textLength < this._charThreshold) {
        parseSuccessful = false;
        // eslint-disable-next-line no-unsanitized/property
        page.innerHTML = pageCacheHtml;

        this._attempts.push({
          articleContent,
          textLength,
        });

        if (this._flagIsActive(this.FLAG_STRIP_UNLIKELYS)) {
          this._removeFlag(this.FLAG_STRIP_UNLIKELYS);
        } else if (this._flagIsActive(this.FLAG_WEIGHT_CLASSES)) {
          this._removeFlag(this.FLAG_WEIGHT_CLASSES);
        } else if (this._flagIsActive(this.FLAG_CLEAN_CONDITIONALLY)) {
          this._removeFlag(this.FLAG_CLEAN_CONDITIONALLY);
        } else {
          // No luck after removing flags, just return the longest text we found during the different loops
          this._attempts.sort(function (a, b) {
            return b.textLength - a.textLength;
          });

          // But first check if we actually have something
          if (!this._attempts[0].textLength) {
            return null;
          }

          articleContent = this._attempts[0].articleContent;
          parseSuccessful = true;
        }
      }

      if (parseSuccessful) {
        // Find out text direction from ancestors of final top candidate.
        var ancestors = [parentOfTopCandidate, topCandidate].concat(
          this._getNodeAncestors(parentOfTopCandidate)
        );
        this._someNode(ancestors, function (ancestor) {
          if (!ancestor.tagName) {
            return false;
          }
          var articleDir = ancestor.getAttribute("dir");
          if (articleDir) {
            this._articleDir = articleDir;
            return true;
          }
          return false;
        });
        return articleContent;
      }
    }
  },

  /**
   * Converts some of the common HTML entities in string to their corresponding characters.
   *
   * @param str {string} - a string to unescape.
   * @return string without HTML entity.
   */
  _unescapeHtmlEntities(str) {
    if (!str) {
      return str;
    }

    var htmlEscapeMap = this.HTML_ESCAPE_MAP;
    return str
      .replace(/&(quot|amp|apos|lt|gt);/g, function (_, tag) {
        return htmlEscapeMap[tag];
      })
      .replace(/&#(?:x([0-9a-f]+)|([0-9]+));/gi, function (_, hex, numStr) {
        var num = parseInt(hex || numStr, hex ? 16 : 10);

        // these character references are replaced by a conforming HTML parser
        if (num == 0 || num > 0x10ffff || (num >= 0xd800 && num <= 0xdfff)) {
          num = 0xfffd;
        }

        return String.fromCodePoint(num);
      });
  },

  /**
   * Try to extract metadata from JSON-LD object.
   * For now, only Schema.org objects of type Article or its subtypes are supported.
   * @return Object with any metadata that could be extracted (possibly none)
   */
  _getJSONLD(doc) {
    var scripts = this._getAllNodesWithTag(doc, ["script"]);

    var metadata;

    this._forEachNode(scripts, function (jsonLdElement) {
      if (
        !metadata &&
        jsonLdElement.getAttribute("type") === "application/ld+json"
      ) {
        try {
          // Strip CDATA markers if present
          var content = jsonLdElement.textContent.replace(
            /^\s*<!\[CDATA\[|\]\]>\s*$/g,
            ""
          );
          var parsed = JSON.parse(content);

          if (Array.isArray(parsed)) {
            parsed = parsed.find(it => {
              return (
                it["@type"] &&
                it["@type"].match(this.REGEXPS.jsonLdArticleTypes)
              );
            });
            if (!parsed) {
              return;
            }
          }

          var schemaDotOrgRegex = /^https?\:\/\/schema\.org\/?$/;
          var matches =
            (typeof parsed["@context"] === "string" &&
              parsed["@context"].match(schemaDotOrgRegex)) ||
            (typeof parsed["@context"] === "object" &&
              typeof parsed["@context"]["@vocab"] == "string" &&
              parsed["@context"]["@vocab"].match(schemaDotOrgRegex));

          if (!matches) {
            return;
          }

          if (!parsed["@type"] && Array.isArray(parsed["@graph"])) {
            parsed = parsed["@graph"].find(it => {
              return (it["@type"] || "").match(this.REGEXPS.jsonLdArticleTypes);
            });
          }

          if (
            !parsed ||
            !parsed["@type"] ||
            !parsed["@type"].match(this.REGEXPS.jsonLdArticleTypes)
          ) {
            return;
          }

          metadata = {};

          if (
            typeof parsed.name === "string" &&
            typeof parsed.headline === "string" &&
            parsed.name !== parsed.headline
          ) {
            // we have both name and headline element in the JSON-LD. They should both be the same but some websites like aktualne.cz
            // put their own name into "name" and the article title to "headline" which confuses Readability. So we try to check if either
            // "name" or "headline" closely matches the html title, and if so, use that one. If not, then we use "name" by default.

            var title = this._getArticleTitle();
            var nameMatches = this._textSimilarity(parsed.name, title) > 0.75;
            var headlineMatches =
              this._textSimilarity(parsed.headline, title) > 0.75;

            if (headlineMatches && !nameMatches) {
              metadata.title = parsed.headline;
            } else {
              metadata.title = parsed.name;
            }
          } else if (typeof parsed.name === "string") {
            metadata.title = parsed.name.trim();
          } else if (typeof parsed.headline === "string") {
            metadata.title = parsed.headline.trim();
          }
          if (parsed.author) {
            if (typeof parsed.author.name === "string") {
              metadata.byline = parsed.author.name.trim();
            } else if (
              Array.isArray(parsed.author) &&
              parsed.author[0] &&
              typeof parsed.author[0].name === "string"
            ) {
              metadata.byline = parsed.author
                .filter(function (author) {
                  return author && typeof author.name === "string";
                })
                .map(function (author) {
                  return author.name.trim();
                })
                .join(", ");
            }
          }
          if (typeof parsed.description === "string") {
            metadata.excerpt = parsed.description.trim();
          }
          if (parsed.publisher && typeof parsed.publisher.name === "string") {
            metadata.siteName = parsed.publisher.name.trim();
          }
          if (typeof parsed.datePublished === "string") {
            metadata.datePublished = parsed.datePublished.trim();
          }
        } catch (err) {
          this.log(err.message);
        }
      }
    });
    return metadata ? metadata : {};
  },

  /**
   * Attempts to get excerpt and byline metadata for the article.
   *
   * @param {Object} jsonld — object containing any metadata that
   * could be extracted from JSON-LD object.
   *
   * @return Object with optional "excerpt" and "byline" properties
   */
  _getArticleMetadata(jsonld) {
    var metadata = {};
    var values = {};
    var metaElements = this._doc.getElementsByTagName("meta");

    // property is a space-separated list of values
    var propertyPattern =
      /\s*(article|dc|dcterm|og|twitter)\s*:\s*(author|creator|description|published_time|title|site_name)\s*/gi;

    // name is a single value
    var namePattern =
      /^\s*(?:(dc|dcterm|og|twitter|parsely|weibo:(article|webpage))\s*[-\.:]\s*)?(author|creator|pub-date|description|title|site_name)\s*$/i;

    // Find description tags.
    this._forEachNode(metaElements, function (element) {
      var elementName = element.getAttribute("name");
      var elementProperty = element.getAttribute("property");
      var content = element.getAttribute("content");
      if (!content) {
        return;
      }
      var matches = null;
      var name = null;

      if (elementProperty) {
        matches = elementProperty.match(propertyPattern);
        if (matches) {
          // Convert to lowercase, and remove any whitespace
          // so we can match below.
          name = matches[0].toLowerCase().replace(/\s/g, "");
          // multiple authors
          values[name] = content.trim();
        }
      }
      if (!matches && elementName && namePattern.test(elementName)) {
        name = elementName;
        if (content) {
          // Convert to lowercase, remove any whitespace, and convert dots
          // to colons so we can match below.
          name = name.toLowerCase().replace(/\s/g, "").replace(/\./g, ":");
          values[name] = content.trim();
        }
      }
    });

    // get title
    metadata.title =
      jsonld.title ||
      values["dc:title"] ||
      values["dcterm:title"] ||
      values["og:title"] ||
      values["weibo:article:title"] ||
      values["weibo:webpage:title"] ||
      values.title ||
      values["twitter:title"] ||
      values["parsely-title"];

    if (!metadata.title) {
      metadata.title = this._getArticleTitle();
    }

    const articleAuthor =
      typeof values["article:author"] === "string" &&
      !this._isUrl(values["article:author"])
        ? values["article:author"]
        : undefined;

    // get author
    metadata.byline =
      jsonld.byline ||
      values["dc:creator"] ||
      values["dcterm:creator"] ||
      values.author ||
      values["parsely-author"] ||
      articleAuthor;

    // get description
    metadata.excerpt =
      jsonld.excerpt ||
      values["dc:description"] ||
      values["dcterm:description"] ||
      values["og:description"] ||
      values["weibo:article:description"] ||
      values["weibo:webpage:description"] ||
      values.description ||
      values["twitter:description"];

    // get site name
    metadata.siteName = jsonld.siteName || values["og:site_name"];

    // get article published time
    metadata.publishedTime =
      jsonld.datePublished ||
      values["article:published_time"] ||
      values["parsely-pub-date"] ||
      null;

    // in many sites the meta value is escaped with HTML entities,
    // so here we need to unescape it
    metadata.title = this._unescapeHtmlEntities(metadata.title);
    metadata.byline = this._unescapeHtmlEntities(metadata.byline);
    metadata.excerpt = this._unescapeHtmlEntities(metadata.excerpt);
    metadata.siteName = this._unescapeHtmlEntities(metadata.siteName);
    metadata.publishedTime = this._unescapeHtmlEntities(metadata.publishedTime);

    return metadata;
  },

  /**
   * Check if node is image, or if node contains exactly only one image
   * whether as a direct child or as its descendants.
   *
   * @param Element
   **/
  _isSingleImage(node) {
    while (node) {
      if (node.tagName === "IMG") {
        return true;
      }
      if (node.children.length !== 1 || node.textContent.trim() !== "") {
        return false;
      }
      node = node.children[0];
    }
    return false;
  },

  /**
   * Find all <noscript> that are located after <img> nodes, and which contain only one
   * <img> element. Replace the first image with the image from inside the <noscript> tag,
   * and remove the <noscript> tag. This improves the quality of the images we use on
   * some sites (e.g. Medium).
   *
   * @param Element
   **/
  _unwrapNoscriptImages(doc) {
    // Find img without source or attributes that might contains image, and remove it.
    // This is done to prevent a placeholder img is replaced by img from noscript in next step.
    var imgs = Array.from(doc.getElementsByTagName("img"));
    this._forEachNode(imgs, function (img) {
      for (var i = 0; i < img.attributes.length; i++) {
        var attr = img.attributes[i];
        switch (attr.name) {
          case "src":
          case "srcset":
          case "data-src":
          case "data-srcset":
            return;
        }

        if (/\.(jpg|jpeg|png|webp)/i.test(attr.value)) {
          return;
        }
      }

      img.remove();
    });

    // Next find noscript and try to extract its image
    var noscripts = Array.from(doc.getElementsByTagName("noscript"));
    this._forEachNode(noscripts, function (noscript) {
      // Parse content of noscript and make sure it only contains image
      if (!this._isSingleImage(noscript)) {
        return;
      }
      var tmp = doc.createElement("div");
      // We're running in the document context, and using unmodified
      // document contents, so doing this should be safe.
      // (Also we heavily discourage people from allowing script to
      // run at all in this document...)
      // eslint-disable-next-line no-unsanitized/property
      tmp.innerHTML = noscript.innerHTML;

      // If noscript has previous sibling and it only contains image,
      // replace it with noscript content. However we also keep old
      // attributes that might contains image.
      var prevElement = noscript.previousElementSibling;
      if (prevElement && this._isSingleImage(prevElement)) {
        var prevImg = prevElement;
        if (prevImg.tagName !== "IMG") {
          prevImg = prevElement.getElementsByTagName("img")[0];
        }

        var newImg = tmp.getElementsByTagName("img")[0];
        for (var i = 0; i < prevImg.attributes.length; i++) {
          var attr = prevImg.attributes[i];
          if (attr.value === "") {
            continue;
          }

          if (
            attr.name === "src" ||
            attr.name === "srcset" ||
            /\.(jpg|jpeg|png|webp)/i.test(attr.value)
          ) {
            if (newImg.getAttribute(attr.name) === attr.value) {
              continue;
            }

            var attrName = attr.name;
            if (newImg.hasAttribute(attrName)) {
              attrName = "data-old-" + attrName;
            }

            newImg.setAttribute(attrName, attr.value);
          }
        }

        noscript.parentNode.replaceChild(tmp.firstElementChild, prevElement);
      }
    });
  },

  /**
   * Removes script tags from the document.
   *
   * @param Element
   **/
  _removeScripts(doc) {
    this._removeNodes(this._getAllNodesWithTag(doc, ["script", "noscript"]));
  },

  /**
   * Check if this node has only whitespace and a single element with given tag
   * Returns false if the DIV node contains non-empty text nodes
   * or if it contains no element with given tag or more than 1 element.
   *
   * @param Element
   * @param string tag of child element
   **/
  _hasSingleTagInsideElement(element, tag) {
    // There should be exactly 1 element child with given tag
    if (element.children.length != 1 || element.children[0].tagName !== tag) {
      return false;
    }

    // And there should be no text nodes with real content
    return !this._someNode(element.childNodes, function (node) {
      return (
        node.nodeType === this.TEXT_NODE &&
        this.REGEXPS.hasContent.test(node.textContent)
      );
    });
  },

  _isElementWithoutContent(node) {
    return (
      node.nodeType === this.ELEMENT_NODE &&
      !node.textContent.trim().length &&
      (!node.children.length ||
        node.children.length ==
          node.getElementsByTagName("br").length +
            node.getElementsByTagName("hr").length)
    );
  },

  /**
   * Determine whether element has any children block level elements.
   *
   * @param Element
   */
  _hasChildBlockElement(element) {
    return this._someNode(element.childNodes, function (node) {
      return (
        this.DIV_TO_P_ELEMS.has(node.tagName) ||
        this._hasChildBlockElement(node)
      );
    });
  },

  /***
   * Determine if a node qualifies as phrasing content.
   * https://developer.mozilla.org/en-US/docs/Web/Guide/HTML/Content_categories#Phrasing_content
   **/
  _isPhrasingContent(node) {
    return (
      node.nodeType === this.TEXT_NODE ||
      this.PHRASING_ELEMS.includes(node.tagName) ||
      ((node.tagName === "A" ||
        node.tagName === "DEL" ||
        node.tagName === "INS") &&
        this._everyNode(node.childNodes, this._isPhrasingContent))
    );
  },

  _isWhitespace(node) {
    return (
      (node.nodeType === this.TEXT_NODE &&
        node.textContent.trim().length === 0) ||
      (node.nodeType === this.ELEMENT_NODE && node.tagName === "BR")
    );
  },

  /**
   * Get the inner text of a node - cross browser compatibly.
   * This also strips out any excess whitespace to be found.
   *
   * @param Element
   * @param Boolean normalizeSpaces (default: true)
   * @return string
   **/
  _getInnerText(e, normalizeSpaces) {
    normalizeSpaces =
      typeof normalizeSpaces === "undefined" ? true : normalizeSpaces;
    var textContent = e.textContent.trim();

    if (normalizeSpaces) {
      return textContent.replace(this.REGEXPS.normalize, " ");
    }
    return textContent;
  },

  /**
   * Get the number of times a string s appears in the node e.
   *
   * @param Element
   * @param string - what to split on. Default is ","
   * @return number (integer)
   **/
  _getCharCount(e, s) {
    s = s || ",";
    return this._getInnerText(e).split(s).length - 1;
  },

  /**
   * Remove the style attribute on every e and under.
   * TODO: Test if getElementsByTagName(*) is faster.
   *
   * @param Element
   * @return void
   **/
  _cleanStyles(e) {
    if (!e || e.tagName.toLowerCase() === "svg") {
      return;
    }

    // Remove `style` and deprecated presentational attributes
    for (var i = 0; i < this.PRESENTATIONAL_ATTRIBUTES.length; i++) {
      e.removeAttribute(this.PRESENTATIONAL_ATTRIBUTES[i]);
    }

    if (this.DEPRECATED_SIZE_ATTRIBUTE_ELEMS.includes(e.tagName)) {
      e.removeAttribute("width");
      e.removeAttribute("height");
    }

    var cur = e.firstElementChild;
    while (cur !== null) {
      this._cleanStyles(cur);
      cur = cur.nextElementSibling;
    }
  },

  /**
   * Get the density of links as a percentage of the content
   * This is the amount of text that is inside a link divided by the total text in the node.
   *
   * @param Element
   * @return number (float)
   **/
  _getLinkDensity(element) {
    var textLength = this._getInnerText(element).length;
    if (textLength === 0) {
      return 0;
    }

    var linkLength = 0;

    // XXX implement _reduceNodeList?
    this._forEachNode(element.getElementsByTagName("a"), function (linkNode) {
      var href = linkNode.getAttribute("href");
      var coefficient = href && this.REGEXPS.hashUrl.test(href) ? 0.3 : 1;
      linkLength += this._getInnerText(linkNode).length * coefficient;
    });

    return linkLength / textLength;
  },

  /**
   * Get an elements class/id weight. Uses regular expressions to tell if this
   * element looks good or bad.
   *
   * @param Element
   * @return number (Integer)
   **/
  _getClassWeight(e) {
    if (!this._flagIsActive(this.FLAG_WEIGHT_CLASSES)) {
      return 0;
    }

    var weight = 0;

    // Look for a special classname
    if (typeof e.className === "string" && e.className !== "") {
      if (this.REGEXPS.negative.test(e.className)) {
        weight -= 25;
      }

      if (this.REGEXPS.positive.test(e.className)) {
        weight += 25;
      }
    }

    // Look for a special ID
    if (typeof e.id === "string" && e.id !== "") {
      if (this.REGEXPS.negative.test(e.id)) {
        weight -= 25;
      }

      if (this.REGEXPS.positive.test(e.id)) {
        weight += 25;
      }
    }

    return weight;
  },

  /**
   * Clean a node of all elements of type "tag".
   * (Unless it's a youtube/vimeo video. People love movies.)
   *
   * @param Element
   * @param string tag to clean
   * @return void
   **/
  _clean(e, tag) {
    var isEmbed = ["object", "embed", "iframe"].includes(tag);

    this._removeNodes(this._getAllNodesWithTag(e, [tag]), function (element) {
      // Allow youtube and vimeo videos through as people usually want to see those.
      if (isEmbed) {
        // First, check the elements attributes to see if any of them contain youtube or vimeo
        for (var i = 0; i < element.attributes.length; i++) {
          if (this._allowedVideoRegex.test(element.attributes[i].value)) {
            return false;
          }
        }

        // For embed with <object> tag, check inner HTML as well.
        if (
          element.tagName === "object" &&
          this._allowedVideoRegex.test(element.innerHTML)
        ) {
          return false;
        }
      }

      return true;
    });
  },

  /**
   * Check if a given node has one of its ancestor tag name matching the
   * provided one.
   * @param  HTMLElement node
   * @param  String      tagName
   * @param  Number      maxDepth
   * @param  Function    filterFn a filter to invoke to determine whether this node 'counts'
   * @return Boolean
   */
  _hasAncestorTag(node, tagName, maxDepth, filterFn) {
    maxDepth = maxDepth || 3;
    tagName = tagName.toUpperCase();
    var depth = 0;
    while (node.parentNode) {
      if (maxDepth > 0 && depth > maxDepth) {
        return false;
      }
      if (
        node.parentNode.tagName === tagName &&
        (!filterFn || filterFn(node.parentNode))
      ) {
        return true;
      }
      node = node.parentNode;
      depth++;
    }
    return false;
  },

  /**
   * Return an object indicating how many rows and columns this table has.
   */
  _getRowAndColumnCount(table) {
    var rows = 0;
    var columns = 0;
    var trs = table.getElementsByTagName("tr");
    for (var i = 0; i < trs.length; i++) {
      var rowspan = trs[i].getAttribute("rowspan") || 0;
      if (rowspan) {
        rowspan = parseInt(rowspan, 10);
      }
      rows += rowspan || 1;

      // Now look for column-related info
      var columnsInThisRow = 0;
      var cells = trs[i].getElementsByTagName("td");
      for (var j = 0; j < cells.length; j++) {
        var colspan = cells[j].getAttribute("colspan") || 0;
        if (colspan) {
          colspan = parseInt(colspan, 10);
        }
        columnsInThisRow += colspan || 1;
      }
      columns = Math.max(columns, columnsInThisRow);
    }
    return { rows, columns };
  },

  /**
   * Look for 'data' (as opposed to 'layout') tables, for which we use
   * similar checks as
   * https://searchfox.org/mozilla-central/rev/f82d5c549f046cb64ce5602bfd894b7ae807c8f8/accessible/generic/TableAccessible.cpp#19
   */
  _markDataTables(root) {
    var tables = root.getElementsByTagName("table");
    for (var i = 0; i < tables.length; i++) {
      var table = tables[i];
      var role = table.getAttribute("role");
      if (role == "presentation") {
        table._readabilityDataTable = false;
        continue;
      }
      var datatable = table.getAttribute("datatable");
      if (datatable == "0") {
        table._readabilityDataTable = false;
        continue;
      }
      var summary = table.getAttribute("summary");
      if (summary) {
        table._readabilityDataTable = true;
        continue;
      }

      var caption = table.getElementsByTagName("caption")[0];
      if (caption && caption.childNodes.length) {
        table._readabilityDataTable = true;
        continue;
      }

      // If the table has a descendant with any of these tags, consider a data table:
      var dataTableDescendants = ["col", "colgroup", "tfoot", "thead", "th"];
      var descendantExists = function (tag) {
        return !!table.getElementsByTagName(tag)[0];
      };
      if (dataTableDescendants.some(descendantExists)) {
        this.log("Data table because found data-y descendant");
        table._readabilityDataTable = true;
        continue;
      }

      // Nested tables indicate a layout table:
      if (table.getElementsByTagName("table")[0]) {
        table._readabilityDataTable = false;
        continue;
      }

      var sizeInfo = this._getRowAndColumnCount(table);

      if (sizeInfo.columns == 1 || sizeInfo.rows == 1) {
        // single colum/row tables are commonly used for page layout purposes.
        table._readabilityDataTable = false;
        continue;
      }

      if (sizeInfo.rows >= 10 || sizeInfo.columns > 4) {
        table._readabilityDataTable = true;
        continue;
      }
      // Now just go by size entirely:
      table._readabilityDataTable = sizeInfo.rows * sizeInfo.columns > 10;
    }
  },

  /* convert images and figures that have properties like data-src into images that can be loaded without JS */
  _fixLazyImages(root) {
    this._forEachNode(
      this._getAllNodesWithTag(root, ["img", "picture", "figure"]),
      function (elem) {
        // In some sites (e.g. Kotaku), they put 1px square image as base64 data uri in the src attribute.
        // So, here we check if the data uri is too short, just might as well remove it.
        if (elem.src && this.REGEXPS.b64DataUrl.test(elem.src)) {
          // Make sure it's not SVG, because SVG can have a meaningful image in under 133 bytes.
          var parts = this.REGEXPS.b64DataUrl.exec(elem.src);
          if (parts[1] === "image/svg+xml") {
            return;
          }

          // Make sure this element has other attributes which contains image.
          // If it doesn't, then this src is important and shouldn't be removed.
          var srcCouldBeRemoved = false;
          for (var i = 0; i < elem.attributes.length; i++) {
            var attr = elem.attributes[i];
            if (attr.name === "src") {
              continue;
            }

            if (/\.(jpg|jpeg|png|webp)/i.test(attr.value)) {
              srcCouldBeRemoved = true;
              break;
            }
          }

          // Here we assume if image is less than 100 bytes (or 133 after encoded to base64)
          // it will be too small, therefore it might be placeholder image.
          if (srcCouldBeRemoved) {
            var b64starts = parts[0].length;
            var b64length = elem.src.length - b64starts;
            if (b64length < 133) {
              elem.removeAttribute("src");
            }
          }
        }

        // also check for "null" to work around https://github.com/jsdom/jsdom/issues/2580
        if (
          (elem.src || (elem.srcset && elem.srcset != "null")) &&
          !elem.className.toLowerCase().includes("lazy")
        ) {
          return;
        }

        for (var j = 0; j < elem.attributes.length; j++) {
          attr = elem.attributes[j];
          if (
            attr.name === "src" ||
            attr.name === "srcset" ||
            attr.name === "alt"
          ) {
            continue;
          }
          var copyTo = null;
          if (/\.(jpg|jpeg|png|webp)\s+\d/.test(attr.value)) {
            copyTo = "srcset";
          } else if (/^\s*\S+\.(jpg|jpeg|png|webp)\S*\s*$/.test(attr.value)) {
            copyTo = "src";
          }
          if (copyTo) {
            //if this is an img or picture, set the attribute directly
            if (elem.tagName === "IMG" || elem.tagName === "PICTURE") {
              elem.setAttribute(copyTo, attr.value);
            } else if (
              elem.tagName === "FIGURE" &&
              !this._getAllNodesWithTag(elem, ["img", "picture"]).length
            ) {
              //if the item is a <figure> that does not contain an image or picture, create one and place it inside the figure
              //see the nytimes-3 testcase for an example
              var img = this._doc.createElement("img");
              img.setAttribute(copyTo, attr.value);
              elem.appendChild(img);
            }
          }
        }
      }
    );
  },

  _getTextDensity(e, tags) {
    var textLength = this._getInnerText(e, true).length;
    if (textLength === 0) {
      return 0;
    }
    var childrenLength = 0;
    var children = this._getAllNodesWithTag(e, tags);
    this._forEachNode(
      children,
      child => (childrenLength += this._getInnerText(child, true).length)
    );
    return childrenLength / textLength;
  },

  /**
   * Clean an element of all tags of type "tag" if they look fishy.
   * "Fishy" is an algorithm based on content length, classnames, link density, number of images & embeds, etc.
   *
   * @return void
   **/
  _cleanConditionally(e, tag) {
    if (!this._flagIsActive(this.FLAG_CLEAN_CONDITIONALLY)) {
      return;
    }

    // Gather counts for other typical elements embedded within.
    // Traverse backwards so we can remove nodes at the same time
    // without effecting the traversal.
    //
    // TODO: Consider taking into account original contentScore here.
    this._removeNodes(this._getAllNodesWithTag(e, [tag]), function (node) {
      // First check if this node IS data table, in which case don't remove it.
      var isDataTable = function (t) {
        return t._readabilityDataTable;
      };

      var isList = tag === "ul" || tag === "ol";
      if (!isList) {
        var listLength = 0;
        var listNodes = this._getAllNodesWithTag(node, ["ul", "ol"]);
        this._forEachNode(
          listNodes,
          list => (listLength += this._getInnerText(list).length)
        );
        isList = listLength / this._getInnerText(node).length > 0.9;
      }

      if (tag === "table" && isDataTable(node)) {
        return false;
      }

      // Next check if we're inside a data table, in which case don't remove it as well.
      if (this._hasAncestorTag(node, "table", -1, isDataTable)) {
        return false;
      }

      if (this._hasAncestorTag(node, "code")) {
        return false;
      }

      // keep element if it has a data tables
      if (
        [...node.getElementsByTagName("table")].some(
          tbl => tbl._readabilityDataTable
        )
      ) {
        return false;
      }

      var weight = this._getClassWeight(node);

      this.log("Cleaning Conditionally", node);

      var contentScore = 0;

      if (weight + contentScore < 0) {
        return true;
      }

      if (this._getCharCount(node, ",") < 10) {
        // If there are not very many commas, and the number of
        // non-paragraph elements is more than paragraphs or other
        // ominous signs, remove the element.
        var p = node.getElementsByTagName("p").length;
        var img = node.getElementsByTagName("img").length;
        var li = node.getElementsByTagName("li").length - 100;
        var input = node.getElementsByTagName("input").length;
        var headingDensity = this._getTextDensity(node, [
          "h1",
          "h2",
          "h3",
          "h4",
          "h5",
          "h6",
        ]);

        var embedCount = 0;
        var embeds = this._getAllNodesWithTag(node, [
          "object",
          "embed",
          "iframe",
        ]);

        for (var i = 0; i < embeds.length; i++) {
          // If this embed has attribute that matches video regex, don't delete it.
          for (var j = 0; j < embeds[i].attributes.length; j++) {
            if (this._allowedVideoRegex.test(embeds[i].attributes[j].value)) {
              return false;
            }
          }

          // For embed with <object> tag, check inner HTML as well.
          if (
            embeds[i].tagName === "object" &&
            this._allowedVideoRegex.test(embeds[i].innerHTML)
          ) {
            return false;
          }

          embedCount++;
        }

        var innerText = this._getInnerText(node);

        // toss any node whose inner text contains nothing but suspicious words
        if (
          this.REGEXPS.adWords.test(innerText) ||
          this.REGEXPS.loadingWords.test(innerText)
        ) {
          return true;
        }

        var contentLength = innerText.length;
        var linkDensity = this._getLinkDensity(node);
        var textishTags = ["SPAN", "LI", "TD"].concat(
          Array.from(this.DIV_TO_P_ELEMS)
        );
        var textDensity = this._getTextDensity(node, textishTags);
        var isFigureChild = this._hasAncestorTag(node, "figure");

        // apply shadiness checks, then check for exceptions
        const shouldRemoveNode = () => {
          const errs = [];
          if (!isFigureChild && img > 1 && p / img < 0.5) {
            errs.push(`Bad p to img ratio (img=${img}, p=${p})`);
          }
          if (!isList && li > p) {
            errs.push(`Too many li's outside of a list. (li=${li} > p=${p})`);
          }
          if (input > Math.floor(p / 3)) {
            errs.push(`Too many inputs per p. (input=${input}, p=${p})`);
          }
          if (
            !isList &&
            !isFigureChild &&
            headingDensity < 0.9 &&
            contentLength < 25 &&
            (img === 0 || img > 2) &&
            linkDensity > 0
          ) {
            errs.push(
              `Suspiciously short. (headingDensity=${headingDensity}, img=${img}, linkDensity=${linkDensity})`
            );
          }
          if (
            !isList &&
            weight < 25 &&
            linkDensity > 0.2 + this._linkDensityModifier
          ) {
            errs.push(
              `Low weight and a little linky. (linkDensity=${linkDensity})`
            );
          }
          if (weight >= 25 && linkDensity > 0.5 + this._linkDensityModifier) {
            errs.push(
              `High weight and mostly links. (linkDensity=${linkDensity})`
            );
          }
          if ((embedCount === 1 && contentLength < 75) || embedCount > 1) {
            errs.push(
              `Suspicious embed. (embedCount=${embedCount}, contentLength=${contentLength})`
            );
          }
          if (img === 0 && textDensity === 0) {
            errs.push(
              `No useful content. (img=${img}, textDensity=${textDensity})`
            );
          }

          if (errs.length) {
            this.log("Checks failed", errs);
            return true;
          }

          return false;
        };

        var haveToRemove = shouldRemoveNode();

        // Allow simple lists of images to remain in pages
        if (isList && haveToRemove) {
          for (var x = 0; x < node.children.length; x++) {
            let child = node.children[x];
            // Don't filter in lists with li's that contain more than one child
            if (child.children.length > 1) {
              return haveToRemove;
            }
          }
          let li_count = node.getElementsByTagName("li").length;
          // Only allow the list to remain if every li contains an image
          if (img == li_count) {
            return false;
          }
        }
        return haveToRemove;
      }
      return false;
    });
  },

  /**
   * Clean out elements that match the specified conditions
   *
   * @param Element
   * @param Function determines whether a node should be removed
   * @return void
   **/
  _cleanMatchedNodes(e, filter) {
    var endOfSearchMarkerNode = this._getNextNode(e, true);
    var next = this._getNextNode(e);
    while (next && next != endOfSearchMarkerNode) {
      if (filter.call(this, next, next.className + " " + next.id)) {
        next = this._removeAndGetNext(next);
      } else {
        next = this._getNextNode(next);
      }
    }
  },

  /**
   * Clean out spurious headers from an Element.
   *
   * @param Element
   * @return void
   **/
  _cleanHeaders(e) {
    let headingNodes = this._getAllNodesWithTag(e, ["h1", "h2"]);
    this._removeNodes(headingNodes, function (node) {
      let shouldRemove = this._getClassWeight(node) < 0;
      if (shouldRemove) {
        this.log("Removing header with low class weight:", node);
      }
      return shouldRemove;
    });
  },

  /**
   * Check if this node is an H1 or H2 element whose content is mostly
   * the same as the article title.
   *
   * @param Element  the node to check.
   * @return boolean indicating whether this is a title-like header.
   */
  _headerDuplicatesTitle(node) {
    if (node.tagName != "H1" && node.tagName != "H2") {
      return false;
    }
    var heading = this._getInnerText(node, false);
    this.log("Evaluating similarity of header:", heading, this._articleTitle);
    return this._textSimilarity(this._articleTitle, heading) > 0.75;
  },

  _flagIsActive(flag) {
    return (this._flags & flag) > 0;
  },

  _removeFlag(flag) {
    this._flags = this._flags & ~flag;
  },

  _isProbablyVisible(node) {
    // Have to null-check node.style and node.className.includes to deal with SVG and MathML nodes.
    return (
      (!node.style || node.style.display != "none") &&
      (!node.style || node.style.visibility != "hidden") &&
      !node.hasAttribute("hidden") &&
      //check for "fallback-image" so that wikimedia math images are displayed
      (!node.hasAttribute("aria-hidden") ||
        node.getAttribute("aria-hidden") != "true" ||
        (node.className &&
          node.className.includes &&
          node.className.includes("fallback-image")))
    );
  },

  /**
   * Runs readability.
   *
   * Workflow:
   *  1. Prep the document by removing script tags, css, etc.
   *  2. Build readability's DOM tree.
   *  3. Grab the article content from the current dom tree.
   *  4. Replace the current DOM tree with the new one.
   *  5. Read peacefully.
   *
   * @return void
   **/
  parse() {
    // Avoid parsing too large documents, as per configuration option
    if (this._maxElemsToParse > 0) {
      var numTags = this._doc.getElementsByTagName("*").length;
      if (numTags > this._maxElemsToParse) {
        throw new Error(
          "Aborting parsing document; " + numTags + " elements found"
        );
      }
    }

    // Unwrap image from noscript
    this._unwrapNoscriptImages(this._doc);

    // Extract JSON-LD metadata before removing scripts
    var jsonLd = this._disableJSONLD ? {} : this._getJSONLD(this._doc);

    // Remove script tags from the document.
    this._removeScripts(this._doc);

    this._prepDocument();

    var metadata = this._getArticleMetadata(jsonLd);
    this._metadata = metadata;
    this._articleTitle = metadata.title;

    var articleContent = this._grabArticle();
    if (!articleContent) {
      return null;
    }

    this.log("Grabbed: " + articleContent.innerHTML);

    this._postProcessContent(articleContent);

    // If we haven't found an excerpt in the article's metadata, use the article's
    // first paragraph as the excerpt. This is used for displaying a preview of
    // the article's content.
    if (!metadata.excerpt) {
      var paragraphs = articleContent.getElementsByTagName("p");
      if (paragraphs.length) {
        metadata.excerpt = paragraphs[0].textContent.trim();
      }
    }

    var textContent = articleContent.textContent;
    return {
      title: this._articleTitle,
      byline: metadata.byline || this._articleByline,
      dir: this._articleDir,
      lang: this._articleLang,
      content: this._serializer(articleContent),
      textContent,
      length: textContent.length,
      excerpt: metadata.excerpt,
      siteName: metadata.siteName || this._articleSiteName,
      publishedTime: metadata.publishedTime,
    };
  },
};

if (typeof module === "object") {
  /* eslint-disable-next-line no-redeclare */
  /* global module */
  module.exports = Readability;
}

var createOrt = function () {
/*!
 * ONNX Runtime Web v1.31.1
 * Copyright (c) Microsoft Corporation. All rights reserved.
 * Licensed under the MIT License.
 */
var nr=Object.defineProperty;var hs=Object.getOwnPropertyDescriptor;var ws=Object.getOwnPropertyNames;var bs=Object.prototype.hasOwnProperty;var or=(r=>typeof require<"u"?require:typeof Proxy<"u"?new Proxy(r,{get:(t,a)=>(typeof require<"u"?require:t)[a]}):r)(function(r){if(typeof require<"u")return require.apply(this,arguments);throw Error('Dynamic require of "'+r+'" is not supported')});var M=(r,t,a)=>()=>{if(a)throw a[0];try{return r&&(t=r(r=0)),t}catch(u){throw a=[u],u}};var pt=(r,t)=>{for(var a in t)nr(r,a,{get:t[a],enumerable:!0})},ys=(r,t,a,u)=>{if(t&&typeof t=="object"||typeof t=="function")for(let o of ws(t))!bs.call(r,o)&&o!==a&&nr(r,o,{get:()=>t[o],enumerable:!(u=hs(t,o))||u.enumerable});return r};var ar=r=>ys(nr({},"__esModule",{value:!0}),r);var Qe,Le,gn,et,En,Tn,Sn,mt=M(()=>{"use strict";Qe=new Map,Le=[],gn=new WeakMap,et=(r,t,a)=>{if(t&&typeof t.init=="function"&&typeof t.createInferenceSessionHandler=="function"){let u=Qe.get(r);if(u===void 0)Qe.set(r,{backend:t,priority:a});else{if(u.priority>a)return;if(u.priority===a&&u.backend!==t)throw new Error(`cannot register backend "${r}" using priority ${a}`)}if(a>=0){let o=Le.indexOf(r);o!==-1&&Le.splice(o,1);for(let d=0;d<Le.length;d++)if(Qe.get(Le[d]).priority<=a){Le.splice(d,0,r);return}Le.push(r)}return}throw new TypeError("not a valid backend")},En=async r=>{let t=Qe.get(r);if(!t)return"backend not found.";if(t.initialized)return t.backend;if(t.aborted)return t.error;{let a=!!t.initPromise;try{if(!a){let u=t.backend,o=gn.get(u);t.initPromise=o?o.then(async()=>u.init(r),async()=>u.init(r)):u.init(r),gn.set(u,t.initPromise)}return await t.initPromise,t.initialized=!0,t.backend}catch(u){return a||(t.error=`${u}`,t.aborted=!0),t.error}finally{delete t.initPromise}}},Tn=async r=>{let t=r.executionProviders||[],a=t.map(l=>typeof l=="string"?l:l.name),u=a.length===0?Le:a,o,d=[],w=new Set;for(let l of u){let m=await En(l);typeof m=="string"?d.push({name:l,err:m}):(o||(o=m),o===m&&w.add(l))}if(!o)throw new Error(`no available backend found. ERR: ${d.map(l=>`[${l.name}] ${l.err}`).join(", ")}`);for(let{name:l,err:m}of d)a.includes(l)&&console.warn(`removing requested execution provider "${l}" from session options because it is not available: ${m}`);let c=t.filter(l=>w.has(typeof l=="string"?l:l.name));return[o,new Proxy(r,{get:(l,m)=>m==="executionProviders"?c:Reflect.get(l,m)})]},Sn=async()=>{let r=[];for(let a of Le){if(typeof Qe.get(a).backend.createLoraAdapterHandler!="function")continue;let u=await En(a);if(typeof u!="string")return u;r.push({name:a,err:u})}let t=r.length===0?"":` ERR: ${r.map(a=>`[${a.name}] ${a.err}`).join(", ")}`;throw new Error(`no available backend supports LoRA adapters.${t}`)}});var vn=M(()=>{"use strict";mt()});var An,On=M(()=>{"use strict";An="1.31.1"});var In,K,sr=M(()=>{"use strict";On();In="warning",K={wasm:{},webgl:{},webgpu:{},versions:{common:An},set logLevel(r){if(r!==void 0){if(typeof r!="string"||["verbose","info","warning","error","fatal"].indexOf(r)===-1)throw new Error(`Unsupported logging level: ${r}`);In=r}},get logLevel(){return In}};Object.defineProperty(K,"logLevel",{enumerable:!0})});var Y,Ln=M(()=>{"use strict";sr();Y=K});var Bn,_n,de,le,De,Pe,ht=M(()=>{"use strict";sr();Bn=(r,t)=>{(typeof K.trace>"u"?!K.wasm.trace:!K.trace)||console.timeStamp(`${r}::ORT::${t}`)},_n=(r,t)=>{let a=new Error().stack?.split(/\r\n|\r|\n/g)||[],u=!1;for(let o=0;o<a.length;o++){if(u&&!a[o].includes("TRACE_FUNC")){let d=`FUNC_${r}::${a[o].trim().split(" ")[1]}`;t&&(d+=`::${t}`),Bn("CPU",d);return}a[o].includes("TRACE_FUNC")&&(u=!0)}},de=r=>{(typeof K.trace>"u"?!K.wasm.trace:!K.trace)||_n("BEGIN",r)},le=r=>{(typeof K.trace>"u"?!K.wasm.trace:!K.trace)||_n("END",r)},De=r=>{(typeof K.trace>"u"?!K.wasm.trace:!K.trace)||console.time(`ORT::${r}`)},Pe=r=>{(typeof K.trace>"u"?!K.wasm.trace:!K.trace)||console.timeEnd(`ORT::${r}`)}});var We,ir=M(()=>{"use strict";mt();ht();We=class r{constructor(t,a){this.backend=t,this.handler=a}static async create(t){if(de(),typeof t!="string"&&!(t instanceof Uint8Array))throw new TypeError("Unexpected argument[0]: must be 'path' or 'buffer'.");let a=await Sn(),u=await a.createLoraAdapterHandler(t);return le(),new r(a,u)}async release(){return this.handler.dispose()}}});var Dn,Pn,xn=M(()=>{"use strict";Dn=(r,t)=>{let a=typeof document<"u"?document.createElement("canvas"):new OffscreenCanvas(1,1);a.width=r.dims[3],a.height=r.dims[2];let u=a.getContext("2d");if(u!=null){let o,d;t?.tensorLayout!==void 0&&t.tensorLayout==="NHWC"?(o=r.dims[2],d=r.dims[3]):(o=r.dims[3],d=r.dims[2]);let w=t?.format!==void 0?t.format:"RGB",c=t?.norm,l,m;c===void 0||c.mean===void 0?l=[255,255,255,255]:typeof c.mean=="number"?l=[c.mean,c.mean,c.mean,c.mean]:(l=[c.mean[0],c.mean[1],c.mean[2],0],c.mean[3]!==void 0&&(l[3]=c.mean[3])),c===void 0||c.bias===void 0?m=[0,0,0,0]:typeof c.bias=="number"?m=[c.bias,c.bias,c.bias,c.bias]:(m=[c.bias[0],c.bias[1],c.bias[2],0],c.bias[3]!==void 0&&(m[3]=c.bias[3]));let h=d*o,g=0,y=h,T=h*2,S=-1;w==="RGBA"?(g=0,y=h,T=h*2,S=h*3):w==="RGB"?(g=0,y=h,T=h*2):w==="RBG"&&(g=0,T=h,y=h*2);for(let U=0;U<d;U++)for(let $=0;$<o;$++){let v=(r.data[g++]-m[0])*l[0],O=(r.data[y++]-m[1])*l[1],R=(r.data[T++]-m[2])*l[2],C=S===-1?255:(r.data[S++]-m[3])*l[3];u.fillStyle="rgba("+v+","+O+","+R+","+C+")",u.fillRect($,U,1,1)}if("toDataURL"in a)return a.toDataURL();throw new Error("toDataURL is not supported")}else throw new Error("Can not access image data")},Pn=(r,t)=>{let a=typeof document<"u"?document.createElement("canvas").getContext("2d"):new OffscreenCanvas(1,1).getContext("2d"),u;if(a!=null){let o,d,w;t?.tensorLayout!==void 0&&t.tensorLayout==="NHWC"?(o=r.dims[2],d=r.dims[1],w=r.dims[3]):(o=r.dims[3],d=r.dims[2],w=r.dims[1]);let c=t!==void 0&&t.format!==void 0?t.format:"RGB",l=t?.norm,m,h;l===void 0||l.mean===void 0?m=[255,255,255,255]:typeof l.mean=="number"?m=[l.mean,l.mean,l.mean,l.mean]:(m=[l.mean[0],l.mean[1],l.mean[2],255],l.mean[3]!==void 0&&(m[3]=l.mean[3])),l===void 0||l.bias===void 0?h=[0,0,0,0]:typeof l.bias=="number"?h=[l.bias,l.bias,l.bias,l.bias]:(h=[l.bias[0],l.bias[1],l.bias[2],0],l.bias[3]!==void 0&&(h[3]=l.bias[3]));let g=d*o;if(t!==void 0&&(t.format!==void 0&&w===4&&t.format!=="RGBA"||w===3&&t.format!=="RGB"&&t.format!=="BGR"))throw new Error("Tensor format doesn't match input tensor dims");let y=4,T=0,S=1,U=2,$=3,v=0,O=g,R=g*2,C=-1;c==="RGBA"?(v=0,O=g,R=g*2,C=g*3):c==="RGB"?(v=0,O=g,R=g*2):c==="RBG"&&(v=0,R=g,O=g*2),u=a.createImageData(o,d);for(let G=0;G<d*o;T+=y,S+=y,U+=y,$+=y,G++)u.data[T]=(r.data[v++]-h[0])*m[0],u.data[S]=(r.data[O++]-h[1])*m[1],u.data[U]=(r.data[R++]-h[2])*m[2],u.data[$]=C===-1?255:(r.data[C++]-h[3])*m[3]}else throw new Error("Can not access image data");return u}});var ur,Un,Cn,Mn,Rn,Nn,Fn=M(()=>{"use strict";wt();ur=(r,t)=>{if(r===void 0)throw new Error("Image buffer must be defined");if(t.height===void 0||t.width===void 0)throw new Error("Image height and width must be defined");if(t.tensorLayout==="NHWC")throw new Error("NHWC Tensor layout is not supported yet");let{height:a,width:u}=t,o=t.norm??{mean:255,bias:0},d,w;typeof o.mean=="number"?d=[o.mean,o.mean,o.mean,o.mean]:d=[o.mean[0],o.mean[1],o.mean[2],o.mean[3]??255],typeof o.bias=="number"?w=[o.bias,o.bias,o.bias,o.bias]:w=[o.bias[0],o.bias[1],o.bias[2],o.bias[3]??0];let c=t.format!==void 0?t.format:"RGBA",l=t.tensorFormat!==void 0&&t.tensorFormat!==void 0?t.tensorFormat:"RGB",m=a*u,h=l==="RGBA"?new Float32Array(m*4):new Float32Array(m*3),g=4,y=0,T=1,S=2,U=3,$=0,v=m,O=m*2,R=-1;c==="RGB"&&(g=3,y=0,T=1,S=2,U=-1),l==="RGBA"?R=m*3:l==="RBG"?($=0,O=m,v=m*2):l==="BGR"&&(O=0,v=m,$=m*2);for(let G=0;G<m;G++,y+=g,S+=g,T+=g,U+=g)h[$++]=(r[y]+w[0])/d[0],h[v++]=(r[T]+w[1])/d[1],h[O++]=(r[S]+w[2])/d[2],R!==-1&&U!==-1&&(h[R++]=(r[U]+w[3])/d[3]);return l==="RGBA"?new re("float32",h,[1,4,a,u]):new re("float32",h,[1,3,a,u])},Un=async(r,t)=>{let a=typeof HTMLImageElement<"u"&&r instanceof HTMLImageElement,u=typeof ImageData<"u"&&r instanceof ImageData,o=typeof ImageBitmap<"u"&&r instanceof ImageBitmap,d=typeof r=="string",w,c=t??{},l=()=>{if(typeof document<"u")return document.createElement("canvas");if(typeof OffscreenCanvas<"u")return new OffscreenCanvas(1,1);throw new Error("Canvas is not supported")},m=h=>typeof HTMLCanvasElement<"u"&&h instanceof HTMLCanvasElement||h instanceof OffscreenCanvas?h.getContext("2d"):null;if(a){let h=l();h.width=r.width,h.height=r.height;let g=m(h);if(g!=null){let y=r.height,T=r.width;if(t!==void 0&&t.resizedHeight!==void 0&&t.resizedWidth!==void 0&&(y=t.resizedHeight,T=t.resizedWidth),t!==void 0){if(c=t,t.tensorFormat!==void 0)throw new Error("Image input config format must be RGBA for HTMLImageElement");c.tensorFormat="RGBA",c.height=y,c.width=T}else c.tensorFormat="RGBA",c.height=y,c.width=T;g.drawImage(r,0,0),w=g.getImageData(0,0,T,y).data}else throw new Error("Can not access image data")}else if(u){let h,g;if(t!==void 0&&t.resizedWidth!==void 0&&t.resizedHeight!==void 0?(h=t.resizedHeight,g=t.resizedWidth):(h=r.height,g=r.width),t!==void 0&&(c=t),c.format="RGBA",c.height=h,c.width=g,t!==void 0){let y=l();y.width=g,y.height=h;let T=m(y);if(T!=null)T.putImageData(r,0,0),w=T.getImageData(0,0,g,h).data;else throw new Error("Can not access image data")}else w=r.data}else if(o){if(t===void 0)throw new Error("Please provide image config with format for Imagebitmap");let h=l();h.width=r.width,h.height=r.height;let g=m(h);if(g!=null){let y=r.height,T=r.width;return g.drawImage(r,0,0,T,y),w=g.getImageData(0,0,T,y).data,c.height=y,c.width=T,ur(w,c)}else throw new Error("Can not access image data")}else{if(d)return new Promise((h,g)=>{let y=l(),T=m(y);if(!r||!T)return g();let S=new Image;S.crossOrigin="Anonymous",S.src=r,S.onload=()=>{y.width=S.width,y.height=S.height,T.drawImage(S,0,0,y.width,y.height);let U=T.getImageData(0,0,y.width,y.height);c.height=y.height,c.width=y.width,h(ur(U.data,c))}});throw new Error("Input data provided is not supported - aborted tensor creation")}if(w!==void 0)return ur(w,c);throw new Error("Input data provided is not supported - aborted tensor creation")},Cn=(r,t)=>{let{width:a,height:u,download:o,dispose:d}=t,w=[1,u,a,4];return new re({location:"texture",type:"float32",texture:r,dims:w,download:o,dispose:d})},Mn=(r,t)=>{let{dataType:a,dims:u,download:o,dispose:d}=t;return new re({location:"gpu-buffer",type:a??"float32",gpuBuffer:r,dims:u,download:o,dispose:d})},Rn=(r,t)=>{let{dataType:a,dims:u,download:o,dispose:d}=t;return new re({location:"ml-tensor",type:a??"float32",mlTensor:r,dims:u,download:o,dispose:d})},Nn=(r,t,a)=>new re({location:"cpu-pinned",type:r,data:t,dims:a??[t.length]})});var xe,tt,kn,Wn,Gn=M(()=>{"use strict";xe=new Map([["float32",Float32Array],["uint8",Uint8Array],["int8",Int8Array],["uint16",Uint16Array],["int16",Int16Array],["int32",Int32Array],["bool",Uint8Array],["float64",Float64Array],["uint32",Uint32Array],["int4",Uint8Array],["uint4",Uint8Array]]),tt=new Map([[Float32Array,"float32"],[Uint8Array,"uint8"],[Int8Array,"int8"],[Uint16Array,"uint16"],[Int16Array,"int16"],[Int32Array,"int32"],[Float64Array,"float64"],[Uint32Array,"uint32"]]),kn=!1,Wn=()=>{if(!kn){kn=!0;let r=typeof BigInt64Array<"u"&&BigInt64Array.from,t=typeof BigUint64Array<"u"&&BigUint64Array.from,a=globalThis.Float16Array,u=typeof a<"u"&&a.from;r&&(xe.set("int64",BigInt64Array),tt.set(BigInt64Array,"int64")),t&&(xe.set("uint64",BigUint64Array),tt.set(BigUint64Array,"uint64")),u?(xe.set("float16",a),tt.set(a,"float16")):xe.set("float16",Uint16Array)}}});var $n,Hn,zn=M(()=>{"use strict";wt();$n=r=>{let t=1;for(let a=0;a<r.length;a++){let u=r[a];if(typeof u!="number"||!Number.isSafeInteger(u))throw new TypeError(`dims[${a}] must be an integer, got: ${u}`);if(u<0)throw new RangeError(`dims[${a}] must be a non-negative integer, got: ${u}`);t*=u}return t},Hn=(r,t)=>{switch(r.location){case"cpu":return new re(r.type,r.data,t);case"cpu-pinned":return new re({location:"cpu-pinned",data:r.data,type:r.type,dims:t});case"texture":return new re({location:"texture",texture:r.texture,type:r.type,dims:t});case"gpu-buffer":return new re({location:"gpu-buffer",gpuBuffer:r.gpuBuffer,type:r.type,dims:t});case"ml-tensor":return new re({location:"ml-tensor",mlTensor:r.mlTensor,type:r.type,dims:t});default:throw new Error(`tensorReshape: tensor location ${r.location} is not supported`)}}});var re,wt=M(()=>{"use strict";xn();Fn();Gn();zn();re=class{constructor(t,a,u){Wn();let o,d;if(typeof t=="object"&&"location"in t)switch(this.dataLocation=t.location,o=t.type,d=t.dims,t.location){case"cpu-pinned":{let c=xe.get(o);if(!c)throw new TypeError(`unsupported type "${o}" to create tensor from pinned buffer`);if(!(t.data instanceof c))throw new TypeError(`buffer should be of type ${c.name}`);this.cpuData=t.data;break}case"texture":{if(o!=="float32")throw new TypeError(`unsupported type "${o}" to create tensor from texture`);this.gpuTextureData=t.texture,this.downloader=t.download,this.disposer=t.dispose;break}case"gpu-buffer":{if(o!=="float32"&&o!=="float16"&&o!=="int32"&&o!=="int64"&&o!=="uint32"&&o!=="uint8"&&o!=="bool"&&o!=="uint4"&&o!=="int4")throw new TypeError(`unsupported type "${o}" to create tensor from gpu buffer`);this.gpuBufferData=t.gpuBuffer,this.downloader=t.download,this.disposer=t.dispose;break}case"ml-tensor":{if(o!=="float32"&&o!=="float16"&&o!=="int32"&&o!=="int64"&&o!=="uint32"&&o!=="uint64"&&o!=="int8"&&o!=="uint8"&&o!=="bool"&&o!=="uint4"&&o!=="int4")throw new TypeError(`unsupported type "${o}" to create tensor from MLTensor`);this.mlTensorData=t.mlTensor,this.downloader=t.download,this.disposer=t.dispose;break}default:throw new Error(`Tensor constructor: unsupported location '${this.dataLocation}'`)}else{let c,l;if(typeof t=="string")if(o=t,l=u,t==="string"){if(!Array.isArray(a))throw new TypeError("A string tensor's data must be a string array.");c=a}else{let m=xe.get(t);if(m===void 0)throw new TypeError(`Unsupported tensor type: ${t}.`);if(Array.isArray(a)){if(t==="float16"&&m===Uint16Array||t==="uint4"||t==="int4")throw new TypeError(`Creating a ${t} tensor from number array is not supported. Please use ${m.name} as data.`);t==="uint64"||t==="int64"?c=m.from(a,BigInt):c=m.from(a)}else if(a instanceof m)c=a;else if(a instanceof Uint8ClampedArray)if(t==="uint8")c=Uint8Array.from(a);else throw new TypeError("A Uint8ClampedArray tensor's data must be type of uint8");else if(t==="float16"&&a instanceof Uint16Array&&m!==Uint16Array)c=new globalThis.Float16Array(a.buffer,a.byteOffset,a.length);else throw new TypeError(`A ${o} tensor's data must be type of ${m}`)}else if(l=a,Array.isArray(t)){if(t.length===0)throw new TypeError("Tensor type cannot be inferred from an empty array.");let m=typeof t[0];if(m==="string")o="string",c=t;else if(m==="boolean")o="bool",c=Uint8Array.from(t);else throw new TypeError(`Invalid element type of data array: ${m}.`)}else if(t instanceof Uint8ClampedArray)o="uint8",c=Uint8Array.from(t);else{let m=tt.get(t.constructor);if(m===void 0)throw new TypeError(`Unsupported type for tensor data: ${t.constructor}.`);o=m,c=t}if(l===void 0)l=[c.length];else if(!Array.isArray(l))throw new TypeError("A tensor's dims must be a number array");d=l,this.cpuData=c,this.dataLocation="cpu"}let w=$n(d);if(this.cpuData&&w!==this.cpuData.length&&!((o==="uint4"||o==="int4")&&Math.ceil(w/2)===this.cpuData.length))throw new Error(`Tensor's size(${w}) does not match data length(${this.cpuData.length}).`);this.type=o,this.dims=d,this.size=w}static async fromImage(t,a){return Un(t,a)}static fromTexture(t,a){return Cn(t,a)}static fromGpuBuffer(t,a){return Mn(t,a)}static fromMLTensor(t,a){return Rn(t,a)}static fromPinnedBuffer(t,a,u){return Nn(t,a,u)}toDataURL(t){return Dn(this,t)}toImageData(t){return Pn(this,t)}get data(){if(this.ensureValid(),!this.cpuData)throw new Error("The data is not on CPU. Use `getData()` to download GPU data to CPU, or use `texture` or `gpuBuffer` property to access the GPU data directly.");return this.cpuData}get location(){return this.dataLocation}get texture(){if(this.ensureValid(),!this.gpuTextureData)throw new Error("The data is not stored as a WebGL texture.");return this.gpuTextureData}get gpuBuffer(){if(this.ensureValid(),!this.gpuBufferData)throw new Error("The data is not stored as a WebGPU buffer.");return this.gpuBufferData}get mlTensor(){if(this.ensureValid(),!this.mlTensorData)throw new Error("The data is not stored as a WebNN MLTensor.");return this.mlTensorData}async getData(t){switch(this.ensureValid(),this.dataLocation){case"cpu":case"cpu-pinned":return this.data;case"texture":case"gpu-buffer":case"ml-tensor":{if(!this.downloader)throw new Error("The current tensor is not created with a specified data downloader.");if(this.isDownloading)throw new Error("The current tensor is being downloaded.");try{this.isDownloading=!0;let a=await this.downloader();return this.downloader=void 0,this.dataLocation="cpu",this.cpuData=a,t&&this.disposer&&(this.disposer(),this.disposer=void 0),a}finally{this.isDownloading=!1}}default:throw new Error(`cannot get data from location: ${this.dataLocation}`)}}dispose(){if(this.isDownloading)throw new Error("The current tensor is being downloaded.");this.disposer&&(this.disposer(),this.disposer=void 0),this.cpuData=void 0,this.gpuTextureData=void 0,this.gpuBufferData=void 0,this.mlTensorData=void 0,this.downloader=void 0,this.isDownloading=void 0,this.dataLocation="none"}ensureValid(){if(this.dataLocation==="none")throw new Error("The tensor is disposed.")}reshape(t){if(this.ensureValid(),this.downloader||this.disposer)throw new Error("Cannot reshape a tensor that owns GPU resource.");return Hn(this,t)}}});var pe,fr=M(()=>{"use strict";wt();pe=re});var bt,jn=M(()=>{"use strict";mt();ir();fr();ht();bt=class r{constructor(t,a){this.handler=t,this.backend=a}async run(t,a,u){de(),De("InferenceSession.run");let o={},d={};if(typeof t!="object"||t===null||t instanceof pe||Array.isArray(t))throw new TypeError("'feeds' must be an object that use input names as keys and OnnxValue as corresponding values.");let w=!0;if(typeof a=="object"){if(a===null)throw new TypeError("Unexpected argument[1]: cannot be null.");if(a instanceof pe)throw new TypeError("'fetches' cannot be a Tensor");if(Array.isArray(a)){if(a.length===0)throw new TypeError("'fetches' cannot be an empty array.");w=!1;for(let h of a){if(typeof h!="string")throw new TypeError("'fetches' must be a string array or an object.");if(this.outputNames.indexOf(h)===-1)throw new RangeError(`'fetches' contains invalid output name: ${h}.`);o[h]=null}if(typeof u=="object"&&u!==null)d=u;else if(typeof u<"u")throw new TypeError("'options' must be an object.")}else{let h=!1,g=Object.getOwnPropertyNames(a);for(let y of this.outputNames)if(g.indexOf(y)!==-1){let T=a[y];(T===null||T instanceof pe)&&(h=!0,w=!1,o[y]=T)}if(h){if(typeof u=="object"&&u!==null)d=u;else if(typeof u<"u")throw new TypeError("'options' must be an object.")}else d=a}}else if(typeof a<"u")throw new TypeError("Unexpected argument[1]: must be 'fetches' or 'options'.");for(let h of this.inputNames)if(typeof t[h]>"u")throw new Error(`input '${h}' is missing in 'feeds'.`);if(w)for(let h of this.outputNames)o[h]=null;let c;if(d.activeLoraAdapters!==void 0){if(!Array.isArray(d.activeLoraAdapters))throw new TypeError("'activeLoraAdapters' must be an array.");c=d.activeLoraAdapters.map(h=>{if(!(h instanceof We))throw new TypeError("'activeLoraAdapters' must be an array of LoraAdapter objects.");if(h.backend!==this.backend)throw new Error("LoRA adapter was created by a different backend than the session.");return h.handler})}let l=await this.handler.run(t,o,d,c),m={};for(let h in l)if(Object.hasOwnProperty.call(l,h)){let g=l[h];g instanceof pe?m[h]=g:m[h]=new pe(g.type,g.data,g.dims)}return Pe("InferenceSession.run"),le(),m}async release(){return this.handler.dispose()}static async create(t,a,u,o){de(),De("InferenceSession.create");let d,w={};if(typeof t=="string"){if(d=t,typeof a=="object"&&a!==null)w=a;else if(typeof a<"u")throw new TypeError("'options' must be an object.")}else if(t instanceof Uint8Array){if(d=t,typeof a=="object"&&a!==null)w=a;else if(typeof a<"u")throw new TypeError("'options' must be an object.")}else if(t instanceof ArrayBuffer||typeof SharedArrayBuffer<"u"&&t instanceof SharedArrayBuffer){let h=t,g=0,y=t.byteLength;if(typeof a=="object"&&a!==null)w=a;else if(typeof a=="number"){if(g=a,!Number.isSafeInteger(g))throw new RangeError("'byteOffset' must be an integer.");if(g<0||g>=h.byteLength)throw new RangeError(`'byteOffset' is out of range [0, ${h.byteLength}).`);if(y=t.byteLength-g,typeof u=="number"){if(y=u,!Number.isSafeInteger(y))throw new RangeError("'byteLength' must be an integer.");if(y<=0||g+y>h.byteLength)throw new RangeError(`'byteLength' is out of range (0, ${h.byteLength-g}].`);if(typeof o=="object"&&o!==null)w=o;else if(typeof o<"u")throw new TypeError("'options' must be an object.")}else if(typeof u<"u")throw new TypeError("'byteLength' must be a number.")}else if(typeof a<"u")throw new TypeError("'options' must be an object.");d=new Uint8Array(h,g,y)}else throw new TypeError("Unexpected argument[0]: must be 'path' or 'buffer'.");let[c,l]=await Tn(w),m=await c.createInferenceSessionHandler(d,l);return Pe("InferenceSession.create"),le(),new r(m,c)}startProfiling(){this.handler.startProfiling()}endProfiling(){this.handler.endProfiling()}get inputNames(){return this.handler.inputNames}get outputNames(){return this.handler.outputNames}get inputMetadata(){return this.handler.inputMetadata}get outputMetadata(){return this.handler.outputMetadata}}});var gs,Vn=M(()=>{"use strict";jn();gs=bt});var Es,Yn=M(()=>{"use strict";ir();Es=We});var qn=M(()=>{"use strict"});var Jn=M(()=>{"use strict"});var Zn=M(()=>{"use strict"});var Xn=M(()=>{"use strict"});var cr={};pt(cr,{InferenceSession:()=>gs,LoraAdapter:()=>Es,TRACE:()=>Bn,TRACE_EVENT_BEGIN:()=>De,TRACE_EVENT_END:()=>Pe,TRACE_FUNC_BEGIN:()=>de,TRACE_FUNC_END:()=>le,Tensor:()=>pe,env:()=>Y,registerBackend:()=>et});var Te=M(()=>{"use strict";vn();Ln();Vn();Yn();fr();qn();Jn();ht();Zn();Xn()});var yt=M(()=>{"use strict"});var to={};pt(to,{default:()=>Ts});var Qn,eo,Ts,ro=M(()=>{"use strict";dr();Ue();gt();Qn="ort-wasm-proxy-worker",eo=globalThis.self?.name===Qn;eo&&(self.onmessage=r=>{let{type:t,in:a}=r.data;try{switch(t){case"init-wasm":Et(a.wasm).then(()=>{Tt(a).then(()=>{postMessage({type:t})},u=>{postMessage({type:t,err:u})})},u=>{postMessage({type:t,err:u})});break;case"init-ep":{let{epName:u,env:o}=a;St(o,u).then(()=>{postMessage({type:t})},d=>{postMessage({type:t,err:d})});break}case"copy-from":{let{buffer:u}=a,o=rt(u);postMessage({type:t,out:o});break}case"create":{let{model:u,options:o}=a;vt(u,o).then(d=>{postMessage({type:t,out:d})},d=>{postMessage({type:t,err:d})});break}case"release":At(a),postMessage({type:t});break;case"run":{let{sessionId:u,inputIndices:o,inputs:d,outputIndices:w,options:c}=a;Ot(u,o,d,w,new Array(w.length).fill(null),c).then(l=>{l.some(m=>m[3]!=="cpu")?postMessage({type:t,err:"Proxy does not support non-cpu tensor location."}):postMessage({type:t,out:l},Lt([...d,...l]))},l=>{postMessage({type:t,err:l})});break}case"end-profiling":It(a),postMessage({type:t});break;default:}}catch(u){postMessage({type:t,err:u})}});Ts=eo?null:r=>new Worker(r??se,{type:"module",name:Qn})});var oo={};pt(oo,{default:()=>Ss});async function no(r={}){var t=r,a=!!globalThis.window,u=!!globalThis.WorkerGlobalScope,o=u&&self.name?.startsWith("em-pthread");t.mountExternalData=(e,n)=>{e.startsWith("./")&&(e=e.substring(2)),(t.$b||(t.$b=new Map)).set(e,n)},t.unmountExternalData=()=>{delete t.$b,delete t.uc,delete t.tc,delete t.vc},globalThis.SharedArrayBuffer??new WebAssembly.Memory({initial:0,maximum:0,shared:!0}).buffer.constructor;var d,w,c=(e,n)=>{throw n},l="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs",m="";if(a||u){try{m=new URL(".",l).href}catch{}u&&(w=e=>{var n=new XMLHttpRequest;return n.open("GET",e,!1),n.responseType="arraybuffer",n.send(null),new Uint8Array(n.response)}),d=async e=>{if(G(e))return new Promise((i,s)=>{var f=new XMLHttpRequest;f.open("GET",e,!0),f.responseType="arraybuffer",f.onload=()=>{f.status==200||f.status==0&&f.response?i(f.response):s(f.status)},f.onerror=s,f.send(null)});var n=await fetch(e,{credentials:"same-origin"});if(n.ok)return n.arrayBuffer();throw Error(n.status+" : "+n.url)}}var h,g,y,T,S,U,$=console.log.bind(console),v=console.error.bind(console),O=$,R=v,C=!1,G=e=>e.startsWith("file://");function b(){Oe.buffer!=H.buffer&&ne()}if(o){let e=function(n){try{var i=n.data,s=i.Yb;if(s==="load"){let f=[];self.onmessage=p=>f.push(p),U=()=>{postMessage({Yb:"loaded"});for(let p of f)e(p);self.onmessage=e};for(let p of i.ic)t[p]&&!t[p].proxy||(t[p]=(...E)=>{postMessage({Yb:"callHandler",hc:p,args:E})},p=="print"&&(O=t[p]),p=="printErr"&&(R=t[p]));Oe=i.nc,ne(),g=i.oc,q(),lt()}else if(s==="run"){(function(f){var p=(b(),J)[f+52>>>2>>>0];f=(b(),J)[f+56>>>2>>>0],pn(p,p-f),_(p)})(i.Xb),Kt(i.Xb,0,0,1,0,0),Tr(),Vt(i.Xb),Q||=!0;try{$o(i.lc,i.bc)}catch(f){if(f!="unwind")throw f}}else i.target!=="setimmediate"&&(s==="checkMailbox"?Q&&ut():s&&(R(`worker: received unknown command ${s}`),R(i)))}catch(f){throw un(),f}};var $s=e,Q=!1;self.onunhandledrejection=n=>{throw n.reason||n},self.onmessage=e}var H,ue,he,I,J,Re,z,j,Ne,L=!1;function ne(){var e=Oe.buffer;t.HEAP8=H=new Int8Array(e),he=new Int16Array(e),t.HEAPU8=ue=new Uint8Array(e),new Uint16Array(e),t.HEAP32=I=new Int32Array(e),t.HEAPU32=J=new Uint32Array(e),Re=new Float32Array(e),z=new Float64Array(e),j=new BigInt64Array(e),new BigUint64Array(e)}function Je(){L=!0,o?U():Ie.Wa()}function oe(e){throw R(e="Aborted("+e+")"),C=!0,e=new WebAssembly.RuntimeError(e+". Build with -sASSERTIONS for more info."),S?.(e),e}function we(){return{a:{V:Ia,f:Ho,v:zo,e:jo,k:Vo,g:Yo,L:qo,b:Jo,G:Zo,ua:Br,j:Xo,N:Pr,La:xr,qa:Ur,sa:Cr,Ma:Mr,Ja:Rr,Ca:Nr,Ia:Fr,$:kr,ra:Wr,oa:Gr,Ka:$r,pa:Hr,Ra:Ko,Fa:Qo,ma:ta,va:ra,ja:na,X:oa,Ea:Vt,Oa:aa,za:sa,Aa:ia,Ba:ua,xa:Yr,ya:qr,ka:Jr,Ta:ca,Qa:pa,M:ma,Y:ha,Pa:da,F:wa,Na:ba,na:ya,u:fa,H:ga,T:ct,la:Ta,da:Ea,Va:Sa,Ga:Kr,Ha:Qr,ta:V,I:en,wa:tn,_:rn,Da:nn,Z:on,aa:cs,O:as,ba:fs,P:os,w:Ya,d:Da,m:Ba,n:La,q:Ga,ca:ts,E:es,o:Ca,Q:rs,C:ss,J:Qa,ea:Ka,W:xa,z:$a,ga:Ja,R:Xa,ha:qa,y:ja,D:ns,c:_a,r:Ua,i:Pa,Ua:ds,l:Ra,p:Na,s:Ma,t:Fa,x:Ha,S:Va,A:is,K:za,B:us,ia:Wa,U:ka,fa:Za,h:Aa,a:Oe,Sa:ye}}}async function q(){function e(s,f){return Ie=s.exports,Ie=(function(){var p=Ie,E=B=>()=>B()>>>0,A=B=>N=>B(N)>>>0;return(p=Object.assign({},p)).Bb=E(p.Bb),p.Db=A(p.Db),p.Rb=A(p.Rb),p.Sb=E(p.Sb),p.Wb=A(p.Wb),p})(),Ze.push(Ie.Eb),s=Ie,t._OrtInit=s.Xa,t._OrtGetLastError=s.Ya,t._OrtCreateSessionOptions=s.Za,t._OrtAppendExecutionProvider=s._a,t._OrtGetEpDevices=s.$a,t._OrtEpDevice_EpName=s.ab,t._OrtAppendExecutionProviderV2=s.bb,t._OrtAddFreeDimensionOverride=s.cb,t._OrtAddSessionConfigEntry=s.db,t._OrtReleaseSessionOptions=s.eb,t._OrtCreateSession=s.fb,t._OrtReleaseSession=s.gb,t._OrtGetInputOutputCount=s.hb,t._OrtGetInputOutputMetadata=s.ib,t._OrtFree=s.jb,t._OrtCreateTensor=s.kb,t._OrtGetTensorData=s.lb,t._OrtReleaseTensor=s.mb,t._OrtCreateLoraAdapter=s.nb,t._OrtReleaseLoraAdapter=s.ob,t._OrtCreateRunOptions=s.pb,t._OrtAddRunConfigEntry=s.qb,t._OrtRunOptionsAddActiveLoraAdapter=s.rb,t._OrtReleaseRunOptions=s.sb,t._OrtCreateBinding=s.tb,t._OrtBindInput=s.ub,t._OrtBindOutput=s.vb,t._OrtClearBoundOutputs=s.wb,t._OrtReleaseBinding=s.xb,t._OrtRunWithBinding=s.yb,t._OrtRun=s.zb,t._OrtEndProfiling=s.Ab,dt=s.Bb,an=t._free=s.Cb,sn=t._malloc=s.Db,Kt=s.Gb,un=s.Hb,fn=s.Ib,cn=s.Jb,Qt=s.Kb,dn=s.Lb,ln=s.Mb,P=s.Nb,Ke=s.Ob,pn=s.Pb,_=s.Qb,er=s.Rb,D=s.Sb,mn=s.Tb,tr=s.Ub,hn=s.Vb,wn=s.Wb,bn=s.Fb,g=f,Ie}var n,i=we();return t.instantiateWasm?new Promise(s=>{t.instantiateWasm(i,(f,p)=>{s(e(f,p))})}):o?e(new WebAssembly.Instance(g,we()),g):(Ne??=t.locateFile?t.locateFile?t.locateFile("ort-wasm-simd-threaded.wasm",m):m+"ort-wasm-simd-threaded.wasm":new URL("ort-wasm-simd-threaded.wasm","https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs").href,n=await(async function(s){var f=Ne;if(!h&&!G(f))try{var p=fetch(f,{credentials:"same-origin"});return await WebAssembly.instantiateStreaming(p,s)}catch(E){R(`wasm streaming compile failed: ${E}`),R("falling back to ArrayBuffer instantiation")}return(async function(E,A){try{var B=await(async function(N){if(!h)try{var te=await d(N);return new Uint8Array(te)}catch{}if(N==Ne&&h)N=new Uint8Array(h);else{if(!w)throw"both async and sync fetching of the wasm failed";N=w(N)}return N})(E);return await WebAssembly.instantiate(B,A)}catch(N){R(`failed to asynchronously prepare wasm: ${N}`),oe(N)}})(f,s)})(i),e(n.instance,n.module))}class X{name="ExitStatus";constructor(n){this.message=`Program terminated with exit(${n})`,this.status=n}}var Gt=e=>{e.terminate(),e.onmessage=()=>{}},Fe=[],be=0,ve=null,at=e=>{ee.length==0&&(vr(),Sr(ee[0]));var n=ee.pop();if(!n)return 6;me.push(n),Ae[e.Xb]=n,n.Xb=e.Xb;var i={Yb:"run",lc:e.kc,bc:e.bc,Xb:e.Xb};return n.postMessage(i,e.fc),0},ae=0,F=(e,n,...i)=>{var s,f=16*i.length,p=D(),E=er(f),A=E>>>3;for(s of i)typeof s=="bigint"?((b(),j)[A++>>>0]=1n,(b(),j)[A++>>>0]=s):((b(),j)[A++>>>0]=0n,(b(),z)[A++>>>0]=s);return e=fn(e,0,f,E,n),_(p),e};function ye(e){if(o)return F(0,1,e);if(y=e,!(0<ae)){for(var n of me)Gt(n);for(n of ee)Gt(n);ee=[],me=[],Ae={},C=!0}c(0,new X(e))}function Z(e){if(o)return F(1,0,e);V(e)}var V=e=>{if(y=e,o)throw Z(e),"unwind";ye(e)},ee=[],me=[],Ze=[],Ae={},Er=e=>{var n=e.Xb;delete Ae[n],ee.push(e),me.splice(me.indexOf(e),1),e.Xb=0,cn(n)};function Tr(){Ze.forEach(e=>e())}var Sr=e=>new Promise(n=>{e.onmessage=f=>{var p=f.data;if(f=p.Yb,p.ac&&p.ac!=dt()){var E=Ae[p.ac];E?E.postMessage(p,p.fc):R(`Internal error! Worker sent a message "${f}" to target pthread ${p.ac}, but that thread no longer exists!`)}else f==="checkMailbox"?ut():f==="spawnThread"?at(p):f==="cleanupThread"?jt(()=>{Er(Ae[p.mc])}):f==="loaded"?(e.loaded=!0,n(e)):p.target==="setimmediate"?e.postMessage(p):f==="uncaughtException"?e.onerror(p.error):f==="callHandler"?t[p.hc](...p.args):f&&R(`worker sent an unknown command ${f}`)},e.onerror=f=>{throw R(`worker sent an error! ${f.filename}:${f.lineno}: ${f.message}`),f};var i,s=[];for(i of[])t.propertyIsEnumerable(i)&&s.push(i);e.postMessage({Yb:"load",ic:s,nc:Oe,oc:g})});function vr(){var e=new Worker((()=>{let n=URL;return "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs">"file:"&&"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs"<"file;"?new n("ort.wasm.bundle.min.mjs","https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs"):new URL("https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs")})(),{type:"module",workerData:"em-pthread",name:"em-pthread"});ee.push(e)}var Oe,Ar=[],x=e=>{var n=Ar[e];return n||(Ar[e]=n=bn.get(e)),n},$o=(e,n)=>{ae=0,e=x(e)(n),0<ae?y=e:Qt(e)},st=[],it=0;function Ho(e){var n=new $t(e>>>=0);return(b(),H)[n.Zb+12>>>0]==0&&(Or(n,!0),it--),Ir(n,!1),st.push(n),wn(e)}var ke=0,zo=()=>{P(0,0);var e=st.pop();mn(e.cc),ke=0};function Or(e,n){n=n?1:0,(b(),H)[e.Zb+12>>>0]=n}function Ir(e,n){n=n?1:0,(b(),H)[e.Zb+13>>>0]=n}class $t{constructor(n){this.cc=n,this.Zb=n-24}}var Ht=e=>{var n=ke;if(!n)return Ke(0),0;var i=new $t(n);(b(),J)[i.Zb+16>>>2>>>0]=n;var s=(b(),J)[i.Zb+4>>>2>>>0];if(!s)return Ke(0),n;for(var f of e){if(f===0||f===s)break;if(hn(f,s,i.Zb+16))return Ke(f),n}return Ke(s),n};function jo(){return Ht([])}function Vo(e){return Ht([e>>>0])}function Yo(e,n,i,s){return Ht([e>>>0,n>>>0,i>>>0,s>>>0])}var qo=()=>{var e=st.pop();e||oe("no exception to throw");var n=e.cc;throw(b(),H)[e.Zb+13>>>0]==0&&(st.push(e),Ir(e,!0),Or(e,!1),it++),tr(n),ke=n};function Jo(e,n,i){var s=new $t(e>>>=0);throw n>>>=0,i>>>=0,(b(),J)[s.Zb+16>>>2>>>0]=0,(b(),J)[s.Zb+4>>>2>>>0]=n,(b(),J)[s.Zb+8>>>2>>>0]=i,tr(e),it++,ke=e}var Zo=()=>it;function Lr(e,n,i,s){return o?F(2,1,e,n,i,s):Br(e,n,i,s)}function Br(e,n,i,s){if(e>>>=0,n>>>=0,i>>>=0,s>>>=0,!globalThis.SharedArrayBuffer)return 6;var f=[];return o&&f.length===0?Lr(e,n,i,s):(e={kc:i,Xb:e,bc:s,fc:f},o?(e.Yb="spawnThread",postMessage(e,f),0):at(e))}function Xo(e){throw ke||=e>>>0,ke}var _r=globalThis.TextDecoder&&new TextDecoder,Dr=(e,n=0,i,s)=>{var f=n>>>=0;if(i=f+i,s)s=i;else{for(;e[f]&&!(f>=i);)++f;s=f}if(16<s-n&&e.buffer&&_r)return _r.decode(e.buffer instanceof ArrayBuffer?e.subarray(n,s):e.slice(n,s));for(f="";n<s;)if(128&(i=e[n++])){var p=63&e[n++];if((224&i)==192)f+=String.fromCharCode((31&i)<<6|p);else{var E=63&e[n++];65536>(i=(240&i)==224?(15&i)<<12|p<<6|E:(7&i)<<18|p<<12|E<<6|63&e[n++])?f+=String.fromCharCode(i):(i-=65536,f+=String.fromCharCode(55296|i>>10,56320|1023&i))}}else f+=String.fromCharCode(i);return f},zt=(e,n,i)=>(e>>>=0)?Dr((b(),ue),e,n,i):"";function Pr(e,n,i){return o?F(3,1,e,n,i):0}function xr(e,n){if(o)return F(4,1,e,n)}function Ur(e,n){if(o)return F(5,1,e,n)}function Cr(e,n,i){if(o)return F(6,1,e,n,i)}function Mr(e,n,i){return o?F(7,1,e,n,i):0}function Rr(e,n){if(o)return F(8,1,e,n)}function Nr(e,n,i){if(o)return F(9,1,e,n,i)}function Fr(e,n,i,s){if(o)return F(10,1,e,n,i,s)}function kr(e,n,i,s){if(o)return F(11,1,e,n,i,s)}function Wr(e,n,i,s){if(o)return F(12,1,e,n,i,s)}function Gr(e){if(o)return F(13,1,e)}function $r(e,n){if(o)return F(14,1,e,n)}function Hr(e,n,i){if(o)return F(15,1,e,n,i)}var Ko=()=>oe("");function Qo(e){Kt(e>>>0,!u,1,!a,131072,!1),Tr()}var jt=e=>{if(!C)try{if(e(),!(0<ae))try{o?dt()&&Qt(y):V(y)}catch(n){n instanceof X||n=="unwind"||c(0,n)}}catch(n){n instanceof X||n=="unwind"||c(0,n)}},ea=!Atomics.waitAsync||globalThis.navigator?.userAgent&&91>Number((navigator.userAgent.match(/Chrom(e|ium)\/([0-9]+)\./)||[])[2]);function Vt(e){e>>>=0,ea||(Atomics.waitAsync((b(),I),e>>>2,e).value.then(ut),e+=128,Atomics.store((b(),I),e>>>2,1))}var ut=()=>jt(()=>{var e=dt();e&&(Vt(e),ln())});function ta(e,n){(e>>>=0)==n>>>0?setTimeout(ut):o?postMessage({ac:e,Yb:"checkMailbox"}):(e=Ae[e])&&e.postMessage({Yb:"checkMailbox"})}var Yt=[];function ra(e,n,i,s,f){for(n>>>=0,f>>>=0,Yt.length=0,i=f>>>3,s=f+s>>>3;i<s;){var p;p=(b(),j)[i++>>>0]?(b(),j)[i++>>>0]:(b(),z)[i++>>>0],Yt.push(p)}return(n?yn[n]:Oa[e])(...Yt)}var na=()=>{ae=0};function oa(e){e>>>=0,o?postMessage({Yb:"cleanupThread",mc:e}):Er(Ae[e])}function aa(e){}function sa(e,n){e=-9007199254740992>e||9007199254740992<e?NaN:Number(e),n>>>=0,e=new Date(1e3*e),(b(),I)[n>>>2>>>0]=e.getUTCSeconds(),(b(),I)[n+4>>>2>>>0]=e.getUTCMinutes(),(b(),I)[n+8>>>2>>>0]=e.getUTCHours(),(b(),I)[n+12>>>2>>>0]=e.getUTCDate(),(b(),I)[n+16>>>2>>>0]=e.getUTCMonth(),(b(),I)[n+20>>>2>>>0]=e.getUTCFullYear()-1900,(b(),I)[n+24>>>2>>>0]=e.getUTCDay(),e=(e.getTime()-Date.UTC(e.getUTCFullYear(),0,1,0,0,0,0))/864e5|0,(b(),I)[n+28>>>2>>>0]=e}var zr=e=>e%4==0&&(e%100!=0||e%400==0),jr=[0,31,60,91,121,152,182,213,244,274,305,335],Vr=[0,31,59,90,120,151,181,212,243,273,304,334];function ia(e,n){e=-9007199254740992>e||9007199254740992<e?NaN:Number(e),n>>>=0,e=new Date(1e3*e),(b(),I)[n>>>2>>>0]=e.getSeconds(),(b(),I)[n+4>>>2>>>0]=e.getMinutes(),(b(),I)[n+8>>>2>>>0]=e.getHours(),(b(),I)[n+12>>>2>>>0]=e.getDate(),(b(),I)[n+16>>>2>>>0]=e.getMonth(),(b(),I)[n+20>>>2>>>0]=e.getFullYear()-1900,(b(),I)[n+24>>>2>>>0]=e.getDay();var i=(zr(e.getFullYear())?jr:Vr)[e.getMonth()]+e.getDate()-1|0;(b(),I)[n+28>>>2>>>0]=i,(b(),I)[n+36>>>2>>>0]=-60*e.getTimezoneOffset(),i=new Date(e.getFullYear(),6,1).getTimezoneOffset();var s=new Date(e.getFullYear(),0,1).getTimezoneOffset();e=0|(i!=s&&e.getTimezoneOffset()==Math.min(s,i)),(b(),I)[n+32>>>2>>>0]=e}function ua(e){e>>>=0;var n=new Date((b(),I)[e+20>>>2>>>0]+1900,(b(),I)[e+16>>>2>>>0],(b(),I)[e+12>>>2>>>0],(b(),I)[e+8>>>2>>>0],(b(),I)[e+4>>>2>>>0],(b(),I)[e>>>2>>>0],0),i=(b(),I)[e+32>>>2>>>0],s=n.getTimezoneOffset(),f=new Date(n.getFullYear(),6,1).getTimezoneOffset(),p=new Date(n.getFullYear(),0,1).getTimezoneOffset(),E=Math.min(p,f);return 0>i?(b(),I)[e+32>>>2>>>0]=+(f!=p&&E==s):0<i!=(E==s)&&(f=Math.max(p,f),n.setTime(n.getTime()+6e4*((0<i?E:f)-s))),(b(),I)[e+24>>>2>>>0]=n.getDay(),i=(zr(n.getFullYear())?jr:Vr)[n.getMonth()]+n.getDate()-1|0,(b(),I)[e+28>>>2>>>0]=i,(b(),I)[e>>>2>>>0]=n.getSeconds(),(b(),I)[e+4>>>2>>>0]=n.getMinutes(),(b(),I)[e+8>>>2>>>0]=n.getHours(),(b(),I)[e+12>>>2>>>0]=n.getDate(),(b(),I)[e+16>>>2>>>0]=n.getMonth(),(b(),I)[e+20>>>2>>>0]=n.getYear(),e=n.getTime(),BigInt(isNaN(e)?-1:e/1e3)}function Yr(e,n,i,s,f,p,E){return o?F(16,1,e,n,i,s,f,p,E):-52}function qr(e,n,i,s,f,p){if(o)return F(17,1,e,n,i,s,f,p)}var Xe={},fa=()=>performance.timeOrigin+performance.now();function Jr(e,n){if(o)return F(18,1,e,n);if(Xe[e]&&(clearTimeout(Xe[e].id),delete Xe[e]),!n)return 0;var i=setTimeout(()=>{delete Xe[e],jt(()=>dn(e,performance.timeOrigin+performance.now()))},n);return Xe[e]={id:i,wc:n},0}var Be=(e,n,i)=>{var s=(b(),ue);if(n>>>=0,0<i){var f=n;i=n+i-1;for(var p=0;p<e.length;++p){var E=e.codePointAt(p);if(127>=E){if(n>=i)break;s[n++>>>0]=E}else if(2047>=E){if(n+1>=i)break;s[n++>>>0]=192|E>>6,s[n++>>>0]=128|63&E}else if(65535>=E){if(n+2>=i)break;s[n++>>>0]=224|E>>12,s[n++>>>0]=128|E>>6&63,s[n++>>>0]=128|63&E}else{if(n+3>=i)break;s[n++>>>0]=240|E>>18,s[n++>>>0]=128|E>>12&63,s[n++>>>0]=128|E>>6&63,s[n++>>>0]=128|63&E,p++}}s[n>>>0]=0,e=n-f}else e=0;return e};function ca(e,n,i,s){e>>>=0,n>>>=0,i>>>=0,s>>>=0;var f=new Date().getFullYear(),p=new Date(f,0,1).getTimezoneOffset();f=new Date(f,6,1).getTimezoneOffset();var E=Math.max(p,f);(b(),J)[e>>>2>>>0]=60*E,(b(),I)[n>>>2>>>0]=+(p!=f),e=(n=A=>{var B=Math.abs(A);return`UTC${0<=A?"-":"+"}${String(Math.floor(B/60)).padStart(2,"0")}${String(B%60).padStart(2,"0")}`})(p),n=n(f),f<p?(Be(e,i,17),Be(n,s,17)):(Be(e,s,17),Be(n,i,17))}var da=()=>Date.now(),la=1;function pa(e,n,i){if(i>>>=0,!(0<=e&&3>=e))return 28;if(e===0)e=Date.now();else{if(!la)return 52;e=performance.timeOrigin+performance.now()}return e=Math.round(1e6*e),(b(),j)[i>>>3>>>0]=BigInt(e),0}var qt=[];function ma(e,n,i){e>>>=0,n>>>=0,i>>>=0,qt.length=0;for(var s;s=(b(),ue)[n++>>>0];){var f=s!=105;i+=(f&=s!=112)&&i%8?4:0,qt.push(s==112?(b(),J)[i>>>2>>>0]:s==106?(b(),j)[i>>>3>>>0]:s==105?(b(),I)[i>>>2>>>0]:(b(),z)[i>>>3>>>0]),i+=f?8:4}return yn[e](...qt)}var ha=()=>{};function wa(e,n){return R(zt(e>>>0,n>>>0))}var ba=()=>{throw ae+=1,"unwind"};function ya(){return 4294901760}var ga=()=>navigator.hardwareConcurrency,_e={},Jt=e=>{for(var n=0,i=0;i<e.length;++i){var s=e.charCodeAt(i);127>=s?n++:2047>=s?n+=2:55296<=s&&57343>=s?(n+=4,++i):n+=3}return n},ft=e=>{var n;return(n=/\bwasm-function\[\d+\]:(0x[0-9a-f]+)/.exec(e))?+n[1]:(n=/:(\d+):\d+(?:\)|$)/.exec(e))?2147483648|+n[1]:0},Zr=e=>{for(var n of e)(e=ft(n))&&(_e[e]=n)};function Ea(){var e=Error().stack.toString().split(`
`);return e[0]=="Error"&&e.shift(),Zr(e),_e.dc=ft(e[3]),_e.jc=e,_e.dc}function ct(e){if(!(e=_e[e>>>0]))return 0;var n;if(n=/^\s+at .*\.wasm\.(.*) \(.*\)$/.exec(e))e=n[1];else if(n=/^\s+at (.*) \(.*\)$/.exec(e))e=n[1];else{if(!(n=/^(.+?)@/.exec(e)))return 0;e=n[1]}an(ct.ec??0),n=Jt(e)+1;var i=sn(n);return i&&Be(e,i,n),ct.ec=i,ct.ec}function Ta(e){e>>>=0;var n=(b(),ue).length;if(e<=n||4294901760<e)return!1;for(var i=1;4>=i;i*=2){var s=n*(1+.2/i);s=Math.min(s,e+100663296);e:{s=(Math.min(4294901760,65536*Math.ceil(Math.max(e,s)/65536))-Oe.buffer.byteLength+65535)/65536|0;try{Oe.grow(s),ne();var f=1;break e}catch{}f=void 0}if(f)return!0}return!1}function Sa(e,n,i){if(e>>>=0,n>>>=0,_e.dc==e)var s=_e.jc;else(s=Error().stack.toString().split(`
`))[0]=="Error"&&s.shift(),Zr(s);for(var f=3;s[f]&&ft(s[f])!=e;)++f;for(e=0;e<i&&s[e+f];++e)(b(),I)[n+4*e>>>2>>>0]=ft(s[e+f]);return e}var Zt,Xt={},Xr=()=>{if(!Zt){var e,n={USER:"web_user",LOGNAME:"web_user",PATH:"/",PWD:"/",HOME:"/home/web_user",LANG:(globalThis.navigator?.language??"C").replace("-","_")+".UTF-8",_:"./this.program"};for(e in Xt)Xt[e]===void 0?delete n[e]:n[e]=Xt[e];var i=[];for(e in n)i.push(`${e}=${n[e]}`);Zt=i}return Zt};function Kr(e,n){if(o)return F(19,1,e,n);e>>>=0,n>>>=0;var i,s=0,f=0;for(i of Xr()){var p=n+s;(b(),J)[e+f>>>2>>>0]=p,s+=Be(i,p,1/0)+1,f+=4}return 0}function Qr(e,n){if(o)return F(20,1,e,n);e>>>=0,n>>>=0;var i=Xr();for(var s of((b(),J)[e>>>2>>>0]=i.length,e=0,i))e+=Jt(s)+1;return(b(),J)[n>>>2>>>0]=e,0}function en(e){return o?F(21,1,e):52}function tn(e,n,i,s,f){return o?F(22,1,e,n,i,s,f):52}function rn(e,n,i,s){return o?F(23,1,e,n,i,s):52}function nn(e,n,i,s){return o?F(24,1,e,n,i,s):70}var va=[null,[],[]];function on(e,n,i,s){if(o)return F(25,1,e,n,i,s);n>>>=0,i>>>=0,s>>>=0;for(var f=0,p=0;p<i;p++){var E=(b(),J)[n>>>2>>>0],A=(b(),J)[n+4>>>2>>>0];n+=8;for(var B=0;B<A;B++){var N=e,te=(b(),ue)[E+B>>>0],ce=va[N];te===0||te===10?((N===1?O:R)(Dr(ce)),ce.length=0):ce.push(te)}f+=A}return(b(),J)[s>>>2>>>0]=f,0}function Aa(e){return e>>>0}o||(function(){for(var e=t.numThreads-1;e--;)vr();Fe.push(async()=>{var n=(async function(){if(!o)return Promise.all(ee.map(Sr))})();be++,await n,--be==0&&ve&&(n=ve,ve=null,n())})})(),o||(Oe=new WebAssembly.Memory({initial:256,maximum:65536,shared:!0}),ne()),t.wasmBinary&&(h=t.wasmBinary),t.stackSave=()=>D(),t.stackRestore=e=>_(e),t.stackAlloc=e=>er(e),t.setValue=function(e,n,i="i8"){switch(i.endsWith("*")&&(i="*"),i){case"i1":case"i8":(b(),H)[e>>>0]=n;break;case"i16":(b(),he)[e>>>1>>>0]=n;break;case"i32":(b(),I)[e>>>2>>>0]=n;break;case"i64":(b(),j)[e>>>3>>>0]=BigInt(n);break;case"float":(b(),Re)[e>>>2>>>0]=n;break;case"double":(b(),z)[e>>>3>>>0]=n;break;case"*":(b(),J)[e>>>2>>>0]=n;break;default:oe(`invalid type for setValue: ${i}`)}},t.getValue=function(e,n="i8"){switch(n.endsWith("*")&&(n="*"),n){case"i1":case"i8":return(b(),H)[e>>>0];case"i16":return(b(),he)[e>>>1>>>0];case"i32":return(b(),I)[e>>>2>>>0];case"i64":return(b(),j)[e>>>3>>>0];case"float":return(b(),Re)[e>>>2>>>0];case"double":return(b(),z)[e>>>3>>>0];case"*":return(b(),J)[e>>>2>>>0];default:oe(`invalid type for getValue: ${n}`)}},t.UTF8ToString=zt,t.stringToUTF8=Be,t.lengthBytesUTF8=Jt;var dt,an,sn,Kt,un,fn,cn,Qt,dn,ln,P,Ke,pn,_,er,D,mn,tr,hn,wn,bn,Ie,Oa=[ye,Z,Lr,Pr,xr,Ur,Cr,Mr,Rr,Nr,Fr,kr,Wr,Gr,$r,Hr,Yr,qr,Jr,Kr,Qr,en,tn,rn,nn,on],yn={1078380:(e,n,i,s,f)=>{if(t===void 0||!t.$b)return 1;if((e=zt(Number(e>>>0))).startsWith("./")&&(e=e.substring(2)),!(e=t.$b.get(e)))return 2;if(n=Number(n>>>0),i=Number(i>>>0),s=Number(s>>>0),n+i>e.byteLength)return 3;try{let p=e.subarray(n,n+i);switch(f){case 0:(b(),ue).set(p,s>>>0);break;case 1:t.pc?t.pc(s,p):t.sc(s,p);break;default:return 4}return 0}catch{return 4}},1079204:()=>typeof navigator<"u"&&navigator.qc?1:0,1079276:()=>typeof wasmOffsetConverter<"u"};function Ia(){return typeof wasmOffsetConverter<"u"}function La(e,n,i,s){var f=D();try{return x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function Ba(e,n,i){var s=D();try{return x(e)(n,i)}catch(f){if(_(s),f!==f+0)throw f;P(1,0)}}function _a(e){var n=D();try{x(e)()}catch(i){if(_(n),i!==i+0)throw i;P(1,0)}}function Da(e,n){var i=D();try{return x(e)(n)}catch(s){if(_(i),s!==s+0)throw s;P(1,0)}}function Pa(e,n,i){var s=D();try{x(e)(n,i)}catch(f){if(_(s),f!==f+0)throw f;P(1,0)}}function xa(e,n,i,s){var f=D();try{return x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function Ua(e,n){var i=D();try{x(e)(n)}catch(s){if(_(i),s!==s+0)throw s;P(1,0)}}function Ca(e,n,i,s,f,p,E){var A=D();try{return x(e)(n,i,s,f,p,E)}catch(B){if(_(A),B!==B+0)throw B;P(1,0)}}function Ma(e,n,i,s,f,p){var E=D();try{x(e)(n,i,s,f,p)}catch(A){if(_(E),A!==A+0)throw A;P(1,0)}}function Ra(e,n,i,s){var f=D();try{x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function Na(e,n,i,s,f){var p=D();try{x(e)(n,i,s,f)}catch(E){if(_(p),E!==E+0)throw E;P(1,0)}}function Fa(e,n,i,s,f,p,E){var A=D();try{x(e)(n,i,s,f,p,E)}catch(B){if(_(A),B!==B+0)throw B;P(1,0)}}function ka(e,n,i,s,f,p,E){var A=D();try{x(e)(n,i,s,f,p,E)}catch(B){if(_(A),B!==B+0)throw B;P(1,0)}}function Wa(e,n,i,s,f,p,E,A){var B=D();try{x(e)(n,i,s,f,p,E,A)}catch(N){if(_(B),N!==N+0)throw N;P(1,0)}}function Ga(e,n,i,s,f){var p=D();try{return x(e)(n,i,s,f)}catch(E){if(_(p),E!==E+0)throw E;P(1,0)}}function $a(e,n,i){var s=D();try{return x(e)(n,i)}catch(f){if(_(s),f!==f+0)throw f;P(1,0)}}function Ha(e,n,i,s,f,p,E,A){var B=D();try{x(e)(n,i,s,f,p,E,A)}catch(N){if(_(B),N!==N+0)throw N;P(1,0)}}function za(e,n,i,s,f,p,E,A,B,N,te,ce){var ge=D();try{x(e)(n,i,s,f,p,E,A,B,N,te,ce)}catch(Ee){if(_(ge),Ee!==Ee+0)throw Ee;P(1,0)}}function ja(e,n,i){var s=D();try{return x(e)(n,i)}catch(f){if(_(s),f!==f+0)throw f;return P(1,0),0n}}function Va(e,n,i,s,f,p,E,A,B){var N=D();try{x(e)(n,i,s,f,p,E,A,B)}catch(te){if(_(N),te!==te+0)throw te;P(1,0)}}function Ya(e){var n=D();try{return x(e)()}catch(i){if(_(n),i!==i+0)throw i;P(1,0)}}function qa(e,n){var i=D();try{return x(e)(n)}catch(s){if(_(i),s!==s+0)throw s;return P(1,0),0n}}function Ja(e,n,i,s){var f=D();try{return x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function Za(e,n,i,s,f,p,E){var A=D();try{x(e)(n,i,s,f,p,E)}catch(B){if(_(A),B!==B+0)throw B;P(1,0)}}function Xa(e){var n=D();try{return x(e)()}catch(i){if(_(n),i!==i+0)throw i;return P(1,0),0n}}function Ka(e,n,i,s,f){var p=D();try{return x(e)(n,i,s,f)}catch(E){if(_(p),E!==E+0)throw E;P(1,0)}}function Qa(e,n,i,s,f,p){var E=D();try{return x(e)(n,i,s,f,p)}catch(A){if(_(E),A!==A+0)throw A;P(1,0)}}function es(e,n,i,s,f,p){var E=D();try{return x(e)(n,i,s,f,p)}catch(A){if(_(E),A!==A+0)throw A;P(1,0)}}function ts(e,n,i,s,f,p){var E=D();try{return x(e)(n,i,s,f,p)}catch(A){if(_(E),A!==A+0)throw A;P(1,0)}}function rs(e,n,i,s,f,p,E,A){var B=D();try{return x(e)(n,i,s,f,p,E,A)}catch(N){if(_(B),N!==N+0)throw N;P(1,0)}}function ns(e,n,i,s,f){var p=D();try{return x(e)(n,i,s,f)}catch(E){if(_(p),E!==E+0)throw E;return P(1,0),0n}}function os(e,n,i,s){var f=D();try{return x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function as(e,n,i,s){var f=D();try{return x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function ss(e,n,i,s,f,p,E,A,B,N,te,ce){var ge=D();try{return x(e)(n,i,s,f,p,E,A,B,N,te,ce)}catch(Ee){if(_(ge),Ee!==Ee+0)throw Ee;P(1,0)}}function is(e,n,i,s,f,p,E,A,B,N,te){var ce=D();try{x(e)(n,i,s,f,p,E,A,B,N,te)}catch(ge){if(_(ce),ge!==ge+0)throw ge;P(1,0)}}function us(e,n,i,s,f,p,E,A,B,N,te,ce,ge,Ee,ls,ps){var ms=D();try{x(e)(n,i,s,f,p,E,A,B,N,te,ce,ge,Ee,ls,ps)}catch(rr){if(_(ms),rr!==rr+0)throw rr;P(1,0)}}function fs(e,n,i){var s=D();try{return x(e)(n,i)}catch(f){if(_(s),f!==f+0)throw f;P(1,0)}}function cs(e,n,i){var s=D();try{return x(e)(n,i)}catch(f){if(_(s),f!==f+0)throw f;P(1,0)}}function ds(e,n,i,s){var f=D();try{x(e)(n,i,s)}catch(p){if(_(f),p!==p+0)throw p;P(1,0)}}function lt(){if(0<be)ve=lt;else if(o)T?.(t),Je();else{for(var e=Fe;0<e.length;)e.shift()(t);0<be?ve=lt:(t.calledRun=!0,C||(Je(),T?.(t)))}}return o||(Ie=await q(),lt()),t.PTR_SIZE=4,L?t:new Promise((e,n)=>{T=e,S=n})}var Ss,vs,ao=M(()=>{"use strict";Ss=no,vs=globalThis.self?.name?.startsWith("em-pthread");vs&&no()});var uo,pr,As,se,fo,lr,Os,Is,co,Ls,so,lo,io,po,gt=M(()=>{"use strict";yt();uo=typeof location>"u"?void 0:location.origin,pr="https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs">"file:"&&"https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs"<"file;",As=()=>{if(!!1){if(pr){let r=URL;return new URL(new r("ort.wasm.bundle.min.mjs","https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs").href,uo).href}return "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs"}},se=As(),fo=()=>{if(se&&!se.startsWith("blob:"))return se.substring(0,se.lastIndexOf("/")+1)},lr=(r,t)=>{try{let a=t??se;return(a?new URL(r,a):new URL(r)).origin===uo}catch{return!1}},Os=(r,t)=>{let a=t??se;try{return(a?new URL(r,a):new URL(r)).href}catch{return}},Is=(r,t)=>`${t??"./"}${r}`,co=async r=>{let a=await(await fetch(r,{credentials:"same-origin"})).blob();return URL.createObjectURL(a)},Ls=async r=>(await import(/*webpackIgnore:true*/ /*@vite-ignore*/r)).default,so=(ro(),ar(to)).default,lo=async()=>{if(!se)throw new Error("Failed to load proxy worker: cannot determine the script source URL.");if(lr(se))return[void 0,so()];let r=await co(se);return[r,so(r)]},io=(ao(),ar(oo)).default,po=async(r,t,a,u)=>{let o=io&&!(r||t);if(o)if(se)o=lr(se)||u&&!a;else if(u&&!a)o=!0;else throw new Error("cannot determine the script source URL.");if(o)return[void 0,io];{let d="ort-wasm-simd-threaded.mjs",w=r??Os(d,t),c=!!1&&a&&w&&!lr(w,t),l=c?await co(w):w??Is(d,t);return[c?l:void 0,await Ls(l)]}}});var mr,hr,Bt,mo,Bs,_s,Ds,Et,k,Ue=M(()=>{"use strict";gt();hr=!1,Bt=!1,mo=!1,Bs=()=>{if(typeof SharedArrayBuffer>"u")return!1;try{return typeof MessageChannel<"u"&&new MessageChannel().port1.postMessage(new SharedArrayBuffer(1)),WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,5,4,1,3,1,1,10,11,1,9,0,65,0,254,16,2,0,26,11]))}catch{return!1}},_s=()=>{try{return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,30,1,28,0,65,0,253,15,253,12,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,253,186,1,26,11]))}catch{return!1}},Ds=()=>{try{return WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,19,1,17,0,65,1,253,15,65,2,253,15,65,3,253,15,253,147,2,11]))}catch{return!1}},Et=async r=>{if(hr)return Promise.resolve();if(Bt)throw new Error("multiple calls to 'initializeWebAssembly()' detected.");if(mo)throw new Error("previous call to 'initializeWebAssembly()' failed.");Bt=!0;let t=r.initTimeout,a=r.numThreads;if(r.simd!==!1){if(r.simd==="relaxed"){if(!Ds())throw new Error("Relaxed WebAssembly SIMD is not supported in the current environment.")}else if(!_s())throw new Error("WebAssembly SIMD is not supported in the current environment.")}let u=Bs();a>1&&!u&&(typeof self<"u"&&!self.crossOriginIsolated&&console.warn("env.wasm.numThreads is set to "+a+", but this will not work unless you enable crossOriginIsolated mode. See https://web.dev/cross-origin-isolation-guide/ for more info."),console.warn("WebAssembly multi-threading is not supported in the current environment. Falling back to single-threading."),r.numThreads=a=1);let o=r.wasmPaths,d=typeof o=="string"?o:void 0,w=o?.mjs,c=w?.href??w,l=o?.wasm,m=l?.href??l,h=r.wasmBinary,[g,y]=await po(c,d,a>1,!!h||!!m),T=!1,S=[];if(t>0&&S.push(new Promise(U=>{setTimeout(()=>{T=!0,U()},t)})),S.push(new Promise((U,$)=>{let v={numThreads:a};if(h)v.wasmBinary=h,v.locateFile=O=>O;else if(m||d)v.locateFile=O=>m??d+O;else if(c&&c.indexOf("blob:")!==0)v.locateFile=O=>new URL(O,c).href;else if(g){let O=fo();O&&(v.locateFile=R=>O+R)}y(v).then(O=>{Bt=!1,hr=!0,mr=O,U(),g&&URL.revokeObjectURL(g)},O=>{Bt=!1,mo=!0,$(O)})})),await Promise.race(S),T)throw new Error(`WebAssembly backend initializing failed due to timeout: ${t}ms`)},k=()=>{if(hr&&mr)return mr;throw new Error("WebAssembly is not initialized yet.")}});var ie,nt,W,_t=M(()=>{"use strict";Ue();ie=(r,t)=>{let a=k(),u=a.lengthBytesUTF8(r)+1,o=a._malloc(u);return a.stringToUTF8(r,o,u),t.push(o),o},nt=(r,t,a,u)=>{if(typeof r=="object"&&r!==null){if(a.has(r))throw new Error("Circular reference in options");a.add(r)}Object.entries(r).forEach(([o,d])=>{let w=t?t+o:o;if(typeof d=="object")nt(d,w+".",a,u);else if(typeof d=="string"||typeof d=="number")u(w,d.toString());else if(typeof d=="boolean")u(w,d?"1":"0");else throw new Error(`Can't handle extra config type: ${typeof d}`)})},W=r=>{let t=k(),a=t.stackSave();try{let u=t.PTR_SIZE,o=t.stackAlloc(2*u);t._OrtGetLastError(o,o+u);let d=Number(t.getValue(o,u===4?"i32":"i64")),w=t.getValue(o+u,"*"),c=w?t.UTF8ToString(w):"";throw new Error(`${r} ERROR_CODE: ${d}, ERROR_MESSAGE: ${c}`)}finally{t.stackRestore(a)}}});var ho,wo=M(()=>{"use strict";Ue();_t();ho=(r,t)=>{let a=k(),u=0,o=[],d=r||{};try{if(r?.logSeverityLevel===void 0)d.logSeverityLevel=2;else if(typeof r.logSeverityLevel!="number"||!Number.isInteger(r.logSeverityLevel)||r.logSeverityLevel<0||r.logSeverityLevel>4)throw new Error(`log severity level is not valid: ${r.logSeverityLevel}`);if(r?.logVerbosityLevel===void 0)d.logVerbosityLevel=0;else if(typeof r.logVerbosityLevel!="number"||!Number.isInteger(r.logVerbosityLevel))throw new Error(`log verbosity level is not valid: ${r.logVerbosityLevel}`);r?.terminate===void 0&&(d.terminate=!1);let w=0;r?.tag!==void 0&&(w=ie(r.tag,o)),u=a._OrtCreateRunOptions(d.logSeverityLevel,d.logVerbosityLevel,!!d.terminate,w),u===0&&W("Can't create run options."),r?.extra!==void 0&&nt(r.extra,"",new WeakSet,(c,l)=>{let m=ie(c,o),h=ie(l,o);a._OrtAddRunConfigEntry(u,m,h)!==0&&W(`Can't set a run config entry: ${c} - ${l}.`)});for(let c of t)a._OrtRunOptionsAddActiveLoraAdapter(u,c)!==0&&W("Can't add an active LoRA adapter.");return[u,o]}catch(w){throw u!==0&&a._OrtReleaseRunOptions(u),o.forEach(c=>a._free(c)),w}}});var Ps,xs,Us,Ge,Cs,bo,yo=M(()=>{"use strict";Ue();_t();Ps=r=>{switch(r){case"disabled":return 0;case"basic":return 1;case"extended":return 2;case"layout":return 3;case"all":return 99;default:throw new Error(`unsupported graph optimization level: ${r}`)}},xs=r=>{switch(r){case"sequential":return 0;case"parallel":return 1;default:throw new Error(`unsupported execution mode: ${r}`)}},Us=r=>{r.extra||(r.extra={}),r.extra.session||(r.extra.session={});let t=r.extra.session;t.use_ort_model_bytes_directly||(t.use_ort_model_bytes_directly="1"),r.executionProviders&&r.executionProviders.some(a=>(typeof a=="string"?a:a.name)==="webgpu")&&(r.enableMemPattern=!1)},Ge=(r,t,a,u)=>{let o=ie(t,u),d=ie(a,u);k()._OrtAddSessionConfigEntry(r,o,d)!==0&&W(`Can't set a session config entry: ${t} - ${a}.`)},Cs=async(r,t,a)=>{let u=t.executionProviders;for(let o of u){let d=typeof o=="string"?o:o.name,w=[],c;switch(d){case"webnn":if(d="WEBNN",Ge(r,"session.disable_quant_qdq","1",a),Ge(r,"session.disable_qdq_constant_folding","1",a),typeof o!="string"){let T=o?.deviceType;T&&Ge(r,"deviceType",T,a)}break;case"webgpu":if(d="JS",typeof o!="string"){let y=o;if(y?.preferredLayout){if(y.preferredLayout!=="NCHW"&&y.preferredLayout!=="NHWC")throw new Error(`preferredLayout must be either 'NCHW' or 'NHWC': ${y.preferredLayout}`);Ge(r,"preferredLayout",y.preferredLayout,a)}}break;case"wasm":case"cpu":continue;default:throw new Error(`not supported execution provider: ${d}`)}let l=w.length,m=0,h=0;if(l>0){m=k()._malloc(l*k().PTR_SIZE),a.push(m),h=k()._malloc(l*k().PTR_SIZE),a.push(h);for(let y=0;y<l;y++)k().setValue(m+y*k().PTR_SIZE,w[y][0],"*"),k().setValue(h+y*k().PTR_SIZE,w[y][1],"*")}let g;if(c!==void 0){let y=k()._malloc(k().PTR_SIZE);a.push(y),k().setValue(y,c[0],"*"),g=await k()._OrtAppendExecutionProviderV2(r,y,1,m,h,l)}else{let y=ie(d,a);g=await k()._OrtAppendExecutionProvider(r,y,m,h,l)}g!==0&&W(`Can't append execution provider: ${d}.`)}},bo=async r=>{let t=k(),a=0,u=[],o=r||{};Us(o);try{let d=Ps(o.graphOptimizationLevel??"all"),w=xs(o.executionMode??"sequential"),c=typeof o.logId=="string"?ie(o.logId,u):0,l=o.logSeverityLevel??2;if(!Number.isInteger(l)||l<0||l>4)throw new Error(`log severity level is not valid: ${l}`);let m=o.logVerbosityLevel??0;if(!Number.isInteger(m)||m<0||m>4)throw new Error(`log verbosity level is not valid: ${m}`);let h=typeof o.optimizedModelFilePath=="string"?ie(o.optimizedModelFilePath,u):0;if(a=t._OrtCreateSessionOptions(d,!!o.enableCpuMemArena,!!o.enableMemPattern,w,!!o.enableProfiling,0,c,l,m,h),a===0&&W("Can't create session options."),o.executionProviders&&await Cs(a,o,u),o.enableGraphCapture!==void 0){if(typeof o.enableGraphCapture!="boolean")throw new Error(`enableGraphCapture must be a boolean value: ${o.enableGraphCapture}`);Ge(a,"enableGraphCapture",o.enableGraphCapture.toString(),u)}if(o.freeDimensionOverrides)for(let[g,y]of Object.entries(o.freeDimensionOverrides)){if(typeof g!="string")throw new Error(`free dimension override name must be a string: ${g}`);if(typeof y!="number"||!Number.isInteger(y)||y<0)throw new Error(`free dimension override value must be a non-negative integer: ${y}`);let T=ie(g,u);t._OrtAddFreeDimensionOverride(a,T,y)!==0&&W(`Can't set a free dimension override: ${g} - ${y}.`)}return o.extra!==void 0&&nt(o.extra,"",new WeakSet,(g,y)=>{Ge(a,g,y,u)}),[a,u]}catch(d){throw a!==0&&t._OrtReleaseSessionOptions(a)!==0&&W("Can't release session options."),u.forEach(w=>t._free(w)),d}}});var $e,Dt,He,go,Eo,Pt,xt,To,wr=M(()=>{"use strict";$e=r=>{switch(r){case"int8":return 3;case"uint8":return 2;case"bool":return 9;case"int16":return 5;case"uint16":return 4;case"int32":return 6;case"uint32":return 12;case"float16":return 10;case"float32":return 1;case"float64":return 11;case"string":return 8;case"int64":return 7;case"uint64":return 13;case"int4":return 22;case"uint4":return 21;default:throw new Error(`unsupported data type: ${r}`)}},Dt=r=>{switch(r){case 3:return"int8";case 2:return"uint8";case 9:return"bool";case 5:return"int16";case 4:return"uint16";case 6:return"int32";case 12:return"uint32";case 10:return"float16";case 1:return"float32";case 11:return"float64";case 8:return"string";case 7:return"int64";case 13:return"uint64";case 22:return"int4";case 21:return"uint4";default:throw new Error(`unsupported data type: ${r}`)}},He=(r,t)=>{let a=[-1,4,1,1,2,2,4,8,-1,1,2,8,4,8,-1,-1,-1,-1,-1,-1,-1,.5,.5][r],u=typeof t=="number"?t:t.reduce((o,d)=>o*d,1);return a>0?Math.ceil(u*a):void 0},go=r=>{switch(r){case"float16":return typeof Float16Array<"u"?Float16Array:Uint16Array;case"float32":return Float32Array;case"uint8":return Uint8Array;case"int8":return Int8Array;case"uint16":return Uint16Array;case"int16":return Int16Array;case"int32":return Int32Array;case"bool":return Uint8Array;case"float64":return Float64Array;case"uint32":return Uint32Array;case"int64":return BigInt64Array;case"uint64":return BigUint64Array;default:throw new Error(`unsupported type: ${r}`)}},Eo=r=>{switch(r){case"verbose":return 0;case"info":return 1;case"warning":return 2;case"error":return 3;case"fatal":return 4;default:throw new Error(`unsupported logging level: ${r}`)}},Pt=r=>r==="float32"||r==="float16"||r==="int32"||r==="int64"||r==="uint32"||r==="uint8"||r==="bool"||r==="uint4"||r==="int4",xt=r=>r==="float32"||r==="float16"||r==="int32"||r==="int64"||r==="uint32"||r==="uint64"||r==="int8"||r==="uint8"||r==="bool"||r==="uint4"||r==="int4",To=r=>{switch(r){case"none":return 0;case"cpu":return 1;case"cpu-pinned":return 2;case"texture":return 3;case"gpu-buffer":return 4;case"ml-tensor":return 5;default:throw new Error(`unsupported data location: ${r}`)}}});var Me,Ut=M(()=>{"use strict";yt();Me=async r=>{if(typeof r=="string")if(!1)try{let{readFile:t}=or("node:fs/promises");return new Uint8Array(await t(r))}catch(t){if(t.code==="ERR_FS_FILE_TOO_LARGE"){let{createReadStream:a}=or("node:fs"),u=a(r),o=[];for await(let d of u)o.push(d);return new Uint8Array(Buffer.concat(o))}throw t}else{let t=await fetch(r);if(!t.ok)throw new Error(`failed to load external data file: ${r}`);let a=t.headers.get("Content-Length"),u=a?parseInt(a,10):0;if(u<1073741824)return new Uint8Array(await t.arrayBuffer());{if(!t.body)throw new Error(`failed to load external data file: ${r}, no response body.`);let o=t.body.getReader(),d;try{d=new ArrayBuffer(u)}catch(c){if(c instanceof RangeError){let l=Math.ceil(u/65536);d=new WebAssembly.Memory({initial:l,maximum:l}).buffer}else throw c}let w=0;for(;;){let{done:c,value:l}=await o.read();if(c)break;let m=l.byteLength;new Uint8Array(d,w,m).set(l),w+=m}return new Uint8Array(d,0,u)}}else return r instanceof Blob?new Uint8Array(await r.arrayBuffer()):r instanceof Uint8Array?r:new Uint8Array(r)}});var Ms,Tt,St,je,Rs,So,rt,vt,At,Ct,Ns,ze,Ao,Oo,vo,Ot,It,Lt,dr=M(()=>{"use strict";Te();wo();yo();wr();Ue();_t();Ut();Ms=(r,t)=>{k()._OrtInit(r,t)!==0&&W("Can't initialize onnxruntime.")},Tt=async r=>{Ms(r.wasm.numThreads,Eo(r.logLevel))},St=async(r,t)=>{k().asyncInit?.();let a=r.webgpu.adapter;if(t==="webgpu"){if(typeof navigator>"u"||!navigator.gpu)throw new Error("WebGPU is not supported in current environment");if(a){if(typeof a.limits!="object"||typeof a.features!="object"||typeof a.requestDevice!="function")throw new Error("Invalid GPU adapter set in `env.webgpu.adapter`. It must be a GPUAdapter object.")}else{let u=r.webgpu.powerPreference;if(u!==void 0&&u!=="low-power"&&u!=="high-performance")throw new Error(`Invalid powerPreference setting: "${u}"`);let o=r.webgpu.forceFallbackAdapter;if(o!==void 0&&typeof o!="boolean")throw new Error(`Invalid forceFallbackAdapter setting: "${o}"`);if(a=await navigator.gpu.requestAdapter({powerPreference:u,forceFallbackAdapter:o}),!a)throw new Error('Failed to get GPU adapter. You may need to enable flag "--enable-unsafe-webgpu" if you are using Chrome.')}}if(t==="webnn"&&(typeof navigator>"u"||!navigator.ml))throw new Error("WebNN is not supported in current environment")},je=new Map,Rs=r=>{let t=k(),a=t.stackSave();try{let u=t.PTR_SIZE,o=t.stackAlloc(2*u);t._OrtGetInputOutputCount(r,o,o+u)!==0&&W("Can't get session input/output count.");let w=u===4?"i32":"i64";return[Number(t.getValue(o,w)),Number(t.getValue(o+u,w))]}finally{t.stackRestore(a)}},So=(r,t)=>{let a=k(),u=a.stackSave(),o=0;try{let d=a.PTR_SIZE,w=a.stackAlloc(2*d);a._OrtGetInputOutputMetadata(r,t,w,w+d)!==0&&W("Can't get session input/output metadata.");let l=Number(a.getValue(w,"*"));o=Number(a.getValue(w+d,"*"));let m=a.HEAP32[o/4];if(m===0)return[l,0];let h=a.HEAPU32[o/4+1],g=[];for(let y=0;y<h;y++){let T=Number(a.getValue(o+8+y*d,"*"));g.push(T!==0?a.UTF8ToString(T):Number(a.getValue(o+8+(y+h)*d,"*")))}return[l,m,g]}finally{a.stackRestore(u),o!==0&&a._OrtFree(o)}},rt=r=>{let t=k(),a=t._malloc(r.byteLength);if(a===0)throw new Error(`Can't create a session. failed to allocate a buffer of size ${r.byteLength}.`);return t.HEAPU8.set(r,a),[a,r.byteLength]},vt=async(r,t)=>{let a,u,o=k();Array.isArray(r)?[a,u]=r:r.buffer===o.HEAPU8.buffer?[a,u]=[r.byteOffset,r.byteLength]:[a,u]=rt(r);let d=0,w=0,c=0,l=[],m=[],h=[];try{if([w,l]=await bo(t),t?.externalData&&o.mountExternalData){let C=[];for(let G of t.externalData){let b=typeof G=="string"?G:G.path,Q=typeof G=="string"?G:G.data;C.push(Me(Q).then(H=>{o.mountExternalData(b,H)}))}await Promise.all(C)}for(let C of t?.executionProviders??[])if((typeof C=="string"?C:C.name)==="webnn"){if(o.shouldTransferToMLTensor=!1,typeof C!="string"){let b=C,Q=b?.context,H=b?.gpuDevice,ue=b?.deviceType,he=b?.powerPreference;Q?o.currentContext=Q:H?o.currentContext=await o.webnnCreateMLContext(H):o.currentContext=await o.webnnCreateMLContext({deviceType:ue,powerPreference:he})}else o.currentContext=await o.webnnCreateMLContext();break}d=await o._OrtCreateSession(a,u,w),o.webgpuOnCreateSession?.(d),d===0&&W("Can't create a session."),o.jsepOnCreateSession?.(),o.currentContext&&(o.webnnRegisterMLContext(d,o.currentContext),o.currentContext=void 0,o.shouldTransferToMLTensor=!0);let[g,y]=Rs(d),T=!!t?.enableGraphCapture,S=[],U=[],$=[],v=[],O=[];for(let C=0;C<g;C++){let[G,b,Q]=So(d,C);G===0&&W("Can't get an input name."),m.push(G);let H=o.UTF8ToString(G);S.push(H),$.push(b===0?{name:H,isTensor:!1}:{name:H,isTensor:!0,type:Dt(b),shape:Q})}for(let C=0;C<y;C++){let[G,b,Q]=So(d,C+g);G===0&&W("Can't get an output name."),h.push(G);let H=o.UTF8ToString(G);U.push(H),v.push(b===0?{name:H,isTensor:!1}:{name:H,isTensor:!0,type:Dt(b),shape:Q})}return je.set(d,[d,m,h,null,T,!1]),[d,S,U,$,v]}catch(g){throw m.forEach(y=>o._OrtFree(y)),h.forEach(y=>o._OrtFree(y)),c!==0&&o._OrtReleaseBinding(c)!==0&&W("Can't release IO binding."),d!==0&&o._OrtReleaseSession(d)!==0&&W("Can't release session."),g}finally{o._free(a),w!==0&&o._OrtReleaseSessionOptions(w)!==0&&W("Can't release session options."),l.forEach(g=>o._free(g)),o.unmountExternalData?.()}},At=r=>{let t=k(),a=je.get(r);if(!a)throw new Error(`cannot release session. invalid session id: ${r}`);let[u,o,d,w,c]=a;w&&(c&&t._OrtClearBoundOutputs(w.handle)!==0&&W("Can't clear bound outputs."),t._OrtReleaseBinding(w.handle)!==0&&W("Can't release IO binding.")),t.jsepOnReleaseSession?.(r),t.webnnOnReleaseSession?.(r),t.webgpuOnReleaseSession?.(r),o.forEach(l=>t._OrtFree(l)),d.forEach(l=>t._OrtFree(l)),t._OrtReleaseSession(u)!==0&&W("Can't release session."),je.delete(r)},Ct=new Map,Ns=1,ze=new Map,Ao=r=>{let t=k(),a=t._malloc(r.byteLength);if(a===0)throw new Error(`Can't create a LoRA adapter. failed to allocate a buffer of size ${r.byteLength}.`);try{t.HEAPU8.set(r,a);let u=t._OrtCreateLoraAdapter(a,r.byteLength);u===0&&W("Can't create a LoRA adapter.");let o=Ns++;return Ct.set(o,u),o}finally{t._free(a)}},Oo=r=>{let t=k(),a=Ct.get(r);if(a===void 0)throw new Error(`cannot release LoRA adapter. invalid adapter id: ${r}`);if(ze.has(r))throw new Error(`cannot release LoRA adapter. the adapter is used by a run in progress. adapter id: ${r}`);t._OrtReleaseLoraAdapter(a)!==0&&W("Can't release LoRA adapter."),Ct.delete(r)},vo=async(r,t,a,u,o,d,w=!1)=>{if(!r){t.push(0);return}let c=k(),l=c.PTR_SIZE,m=r[0],h=r[1],g=r[3],y=g,T,S;if(m==="string"&&(g==="gpu-buffer"||g==="ml-tensor"))throw new Error("String tensor is not supported on GPU.");if(w&&g!=="gpu-buffer")throw new Error(`External buffer must be provided for input/output index ${d} when enableGraphCapture is true.`);if(g==="gpu-buffer"){let v=r[2].gpuBuffer;S=He($e(m),h);{let O=c.jsepRegisterBuffer;if(!O)throw new Error('Tensor location "gpu-buffer" is not supported without using WebGPU.');T=O(u,d,v,S)}}else if(g==="ml-tensor"){let v=r[2].mlTensor;S=He($e(m),h);let O=c.webnnRegisterMLTensor;if(!O)throw new Error('Tensor location "ml-tensor" is not supported without using WebNN.');T=O(u,v,$e(m),h)}else{let v=r[2];if(Array.isArray(v)){S=l*v.length,T=c._malloc(S),a.push(T);for(let O=0;O<v.length;O++){if(typeof v[O]!="string")throw new TypeError(`tensor data at index ${O} is not a string`);c.setValue(T+O*l,ie(v[O],a),"*")}}else{let O=c.webnnIsGraphInput,R=c.webnnIsGraphOutput;if(m!=="string"&&O&&R){let C=c.UTF8ToString(o);if(O(u,C)||R(u,C)){let G=$e(m);S=He(G,h),y="ml-tensor";let b=c.webnnCreateTemporaryTensor,Q=c.webnnUploadTensor;if(!b||!Q)throw new Error('Tensor location "ml-tensor" is not supported without using WebNN.');let H=await b(u,G,h);Q(H,new Uint8Array(v.buffer,v.byteOffset,v.byteLength)),T=H}else S=v.byteLength,T=c._malloc(S),a.push(T),c.HEAPU8.set(new Uint8Array(v.buffer,v.byteOffset,S),T)}else S=v.byteLength,T=c._malloc(S),a.push(T),c.HEAPU8.set(new Uint8Array(v.buffer,v.byteOffset,S),T)}}let U=c.stackSave(),$=c.stackAlloc(4*h.length);try{h.forEach((O,R)=>c.setValue($+R*l,O,l===4?"i32":"i64"));let v=c._OrtCreateTensor($e(m),T,S,$,h.length,To(y));v===0&&W(`Can't create tensor for input/output. session=${u}, index=${d}.`),t.push(v)}finally{c.stackRestore(U)}},Ot=async(r,t,a,u,o,d,w=[])=>{let c=k(),l=c.PTR_SIZE,m=je.get(r);if(!m)throw new Error(`cannot run inference. invalid session id: ${r}`);let h=m[0],g=m[1],y=m[2],T=m[3],S=m[4],U=m[5],$=[];if(w.length>0){if(T)throw new Error("LoRA adapters are not supported for a session that uses IO binding, e.g. when an output is preferred to be on GPU, or when the WebNN execution provider produces an output.");for(let z of w){let j=Ct.get(z);if(j===void 0)throw new Error(`cannot run inference. invalid LoRA adapter id: ${z}`);$.push(j)}}let v=t.length,O=u.length,R=0,C=[],G=[],b=[],Q=[],H=[],ue=c.stackSave(),he=c.stackAlloc(v*l),I=c.stackAlloc(v*l),J=c.stackAlloc(O*l),Re=c.stackAlloc(O*l);try{for(let L of w)ze.set(L,(ze.get(L)??0)+1);[R,C]=ho(d,$),De("wasm prepareInputOutputTensor");for(let L=0;L<v;L++)await vo(a[L],G,Q,r,g[t[L]],t[L],S);for(let L=0;L<O;L++)await vo(o[L],b,Q,r,y[u[L]],v+u[L],S);Pe("wasm prepareInputOutputTensor");for(let L=0;L<v;L++)c.setValue(he+L*l,G[L],"*"),c.setValue(I+L*l,g[t[L]],"*");for(let L=0;L<O;L++)c.setValue(J+L*l,b[L],"*"),c.setValue(Re+L*l,y[u[L]],"*");c.jsepOnRunStart?.(h),c.webnnOnRunStart?.(h);let z;z=await c._OrtRun(h,I,he,v,Re,O,J,R),z!==0&&W("failed to call OrtRun().");let j=[],Ne=[];De("wasm ProcessOutputTensor");for(let L=0;L<O;L++){let ne=Number(c.getValue(J+L*l,"*"));if(ne===b[L]||H.includes(b[L])){j.push(o[L]),ne!==b[L]&&c._OrtReleaseTensor(ne)!==0&&W("Can't release tensor.");continue}let Je=c.stackSave(),oe=c.stackAlloc(4*l),we=!1,q,X=0;try{c._OrtGetTensorData(ne,oe,oe+l,oe+2*l,oe+3*l)!==0&&W(`Can't access output tensor data on index ${L}.`);let Fe=l===4?"i32":"i64",be=Number(c.getValue(oe,Fe));X=c.getValue(oe+l,"*");let ve=c.getValue(oe+l*2,"*"),at=Number(c.getValue(oe+l*3,Fe)),ae=[];for(let Z=0;Z<at;Z++)ae.push(Number(c.getValue(ve+Z*l,Fe)));c._OrtFree(ve)!==0&&W("Can't free memory for tensor dims.");let F=ae.reduce((Z,V)=>Z*V,1);q=Dt(be);let ye=T?.outputPreferredLocations[u[L]];if(q==="string"){if(ye==="gpu-buffer"||ye==="ml-tensor")throw new Error("String tensor is not supported on GPU.");let Z=[];for(let V=0;V<F;V++){let ee=c.getValue(X+V*l,"*"),me=c.getValue(X+(V+1)*l,"*"),Ze=V===F-1?void 0:me-ee;Z.push(c.UTF8ToString(ee,Ze))}j.push([q,ae,Z,"cpu"])}else if(ye==="gpu-buffer"&&F>0){let Z=c.jsepGetBuffer;if(!Z)throw new Error('preferredLocation "gpu-buffer" is not supported without using WebGPU.');let V=Z(X),ee=He(be,F);if(ee===void 0||!Pt(q))throw new Error(`Unsupported data type: ${q}`);we=!0,j.push([q,ae,{gpuBuffer:V,download:c.jsepCreateDownloader(V,ee,q),dispose:()=>{c._OrtReleaseTensor(ne)!==0&&W("Can't release tensor.")}},"gpu-buffer"])}else if(ye==="ml-tensor"&&F>0){let Z=c.webnnEnsureTensor,V=c.webnnIsGraphInputOutputTypeSupported;if(!Z||!V)throw new Error('preferredLocation "ml-tensor" is not supported without using WebNN.');if(He(be,F)===void 0||!xt(q))throw new Error(`Unsupported data type: ${q}`);if(!V(r,q,!1))throw new Error(`preferredLocation "ml-tensor" for ${q} output is not supported by current WebNN Context.`);let me=await Z(r,X,be,ae,!1);we=!0,j.push([q,ae,{mlTensor:me,download:c.webnnCreateMLTensorDownloader(X,q),dispose:()=>{c.webnnReleaseTensorId(X),c._OrtReleaseTensor(ne)}},"ml-tensor"])}else if(ye==="ml-tensor-cpu-output"&&F>0){let Z=c.webnnCreateMLTensorDownloader(X,q)(),V=j.length;we=!0,Ne.push((async()=>{let ee=[V,await Z];return c.webnnReleaseTensorId(X),c._OrtReleaseTensor(ne),ee})()),j.push([q,ae,[],"cpu"])}else{let Z=go(q),V=new Z(F);new Uint8Array(V.buffer,V.byteOffset,V.byteLength).set(c.HEAPU8.subarray(X,X+V.byteLength)),j.push([q,ae,V,"cpu"])}}finally{c.stackRestore(Je),q==="string"&&X&&c._free(X),we||c._OrtReleaseTensor(ne)}}T&&!S&&(c._OrtClearBoundOutputs(T.handle)!==0&&W("Can't clear bound outputs."),je.set(r,[h,g,y,T,S,!1]));for(let[L,ne]of await Promise.all(Ne))j[L][2]=ne;return Pe("wasm ProcessOutputTensor"),j}finally{c.webnnOnRunEnd?.(h),c.stackRestore(ue),G.forEach(z=>c._OrtReleaseTensor(z)),b.forEach(z=>c._OrtReleaseTensor(z)),Q.forEach(z=>c._free(z)),R!==0&&c._OrtReleaseRunOptions(R),C.forEach(z=>c._free(z));for(let z of w){let j=ze.get(z)-1;j===0?ze.delete(z):ze.set(z,j)}}},It=r=>{let t=k(),a=je.get(r);if(!a)throw new Error("invalid session id");let u=a[0],o=t._OrtEndProfiling(u);o===0&&W("Can't get an profile file name."),t._OrtFree(o)},Lt=r=>{let t=[];for(let a of r){let u=a[2];!Array.isArray(u)&&"buffer"in u&&t.push(u.buffer)}return t}});var Se,fe,ot,Rt,Nt,Mt,br,yr,Ve,Ye,ks,Io,Lo,Bo,_o,Do,Po,xo,Uo,Co,Ft=M(()=>{"use strict";Te();dr();Ue();gt();Ut();Se=()=>!!Y.wasm.proxy&&typeof document<"u",ot=!1,Rt=!1,Nt=!1,yr=new Map,Ve=(r,t)=>{let a=yr.get(r);a?a.push(t):yr.set(r,[t])},Ye=()=>{if(ot||!Rt||Nt||!fe)throw new Error("worker not ready")},ks=r=>{switch(r.data.type){case"init-wasm":ot=!1,r.data.err?(Nt=!0,br[1](r.data.err)):(Rt=!0,br[0]()),Mt&&(URL.revokeObjectURL(Mt),Mt=void 0);break;case"init-ep":case"copy-from":case"create":case"release":case"run":case"end-profiling":{let t=yr.get(r.data.type);r.data.err?t.shift()[1](r.data.err):t.shift()[0](r.data.out);break}default:}},Io=async()=>{if(!Rt){if(ot)throw new Error("multiple calls to 'initWasm()' detected.");if(Nt)throw new Error("previous call to 'initWasm()' failed.");if(ot=!0,Se())return new Promise((r,t)=>{fe?.terminate(),lo().then(([a,u])=>{try{fe=u,fe.onerror=d=>t(d),fe.onmessage=ks,br=[r,t];let o={type:"init-wasm",in:Y};!o.in.wasm.wasmPaths&&(a||pr)&&(o.in.wasm.wasmPaths={wasm:new URL("ort-wasm-simd-threaded.wasm","https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs").href}),fe.postMessage(o),Mt=a}catch(o){t(o)}},t)});try{await Et(Y.wasm),await Tt(Y),Rt=!0}catch(r){throw Nt=!0,r}finally{ot=!1}}},Lo=async r=>{if(Se())return Ye(),new Promise((t,a)=>{Ve("init-ep",[t,a]);let u={type:"init-ep",in:{epName:r,env:Y}};fe.postMessage(u)});await St(Y,r)},Bo=async r=>Se()?(Ye(),new Promise((t,a)=>{Ve("copy-from",[t,a]);let u={type:"copy-from",in:{buffer:r}};fe.postMessage(u,[r.buffer])})):rt(r),_o=async(r,t)=>{if(Se()){if(t?.preferredOutputLocation)throw new Error('session option "preferredOutputLocation" is not supported for proxy.');return Ye(),new Promise((a,u)=>{Ve("create",[a,u]);let o={type:"create",in:{model:r,options:{...t}}},d=[];r instanceof Uint8Array&&d.push(r.buffer),fe.postMessage(o,d)})}else return vt(r,t)},Do=async r=>{if(Se())return Ye(),new Promise((t,a)=>{Ve("release",[t,a]);let u={type:"release",in:r};fe.postMessage(u)});At(r)},Po=async r=>{if(Se())throw new Error("LoRA adapter is not supported for proxy.");let t=typeof r=="string"?await Me(r):r;return Ao(t)},xo=async r=>{if(Se())throw new Error("LoRA adapter is not supported for proxy.");Oo(r)},Uo=async(r,t,a,u,o,d,w)=>{if(Se()){if(w.length>0)throw new Error("LoRA adapter is not supported for proxy.");if(a.some(c=>c[3]!=="cpu"))throw new Error("input tensor on GPU is not supported for proxy.");if(o.some(c=>c))throw new Error("pre-allocated output tensor is not supported for proxy.");return Ye(),new Promise((c,l)=>{Ve("run",[c,l]);let m=a,h={type:"run",in:{sessionId:r,inputIndices:t,inputs:m,outputIndices:u,options:d}};fe.postMessage(h,Lt(m))})}else return Ot(r,t,a,u,o,d,w)},Co=async r=>{if(Se())return Ye(),new Promise((t,a)=>{Ve("end-profiling",[t,a]);let u={type:"end-profiling",in:r};fe.postMessage(u)});It(r)}});var qe,gr=M(()=>{"use strict";Te();Ft();qe=class{async loadAdapter(t){de(),this.adapterId=await Po(t),le()}async dispose(){return xo(this.adapterId)}}});var Mo,Ws,kt,Ro=M(()=>{"use strict";Te();gr();Ft();wr();yt();Ut();Mo=(r,t)=>{switch(r.location){case"cpu":return[r.type,r.dims,r.data,"cpu"];case"gpu-buffer":return[r.type,r.dims,{gpuBuffer:r.gpuBuffer},"gpu-buffer"];case"ml-tensor":return[r.type,r.dims,{mlTensor:r.mlTensor},"ml-tensor"];default:throw new Error(`invalid data location: ${r.location} for ${t()}`)}},Ws=r=>{switch(r[3]){case"cpu":return new pe(r[0],r[2],r[1]);case"gpu-buffer":{let t=r[0];if(!Pt(t))throw new Error(`not supported data type: ${t} for deserializing GPU tensor`);let{gpuBuffer:a,download:u,dispose:o}=r[2];return pe.fromGpuBuffer(a,{dataType:t,dims:r[1],download:u,dispose:o})}case"ml-tensor":{let t=r[0];if(!xt(t))throw new Error(`not supported data type: ${t} for deserializing MLTensor tensor`);let{mlTensor:a,download:u,dispose:o}=r[2];return pe.fromMLTensor(a,{dataType:t,dims:r[1],download:u,dispose:o})}default:throw new Error(`invalid data location: ${r[3]}`)}},kt=class{async fetchModelAndCopyToWasmMemory(t){return Bo(await Me(t))}async loadModel(t,a){de();let u;typeof t=="string"?u=await this.fetchModelAndCopyToWasmMemory(t):u=t,[this.sessionId,this.inputNames,this.outputNames,this.inputMetadata,this.outputMetadata]=await _o(u,a),le()}async dispose(){return Do(this.sessionId)}async run(t,a,u,o=[]){de();let d=o.map(S=>{if(!(S instanceof qe))throw new Error("LoRA adapter was not created by the WebAssembly backend.");return S.adapterId}),w=[],c=[];Object.entries(t).forEach(S=>{let U=S[0],$=S[1],v=this.inputNames.indexOf(U);if(v===-1)throw new Error(`invalid input '${U}'`);w.push($),c.push(v)});let l=[],m=[];Object.entries(a).forEach(S=>{let U=S[0],$=S[1],v=this.outputNames.indexOf(U);if(v===-1)throw new Error(`invalid output '${U}'`);l.push($),m.push(v)});let h=w.map((S,U)=>Mo(S,()=>`input "${this.inputNames[c[U]]}"`)),g=l.map((S,U)=>S?Mo(S,()=>`output "${this.outputNames[m[U]]}"`):null),y=await Uo(this.sessionId,c,h,m,g,u,d),T={};for(let S=0;S<y.length;S++)T[this.outputNames[m[S]]]=l[S]??Ws(y[S]);return le(),T}startProfiling(){}endProfiling(){Co(this.sessionId)}}});var No,Fo=M(()=>{"use strict";No=r=>{if(r?.epContextDataRead)throw new Error('session option "epContextDataRead" is not supported by ONNX Runtime Web')}});var Wo={};pt(Wo,{OnnxruntimeWebAssemblyBackend:()=>Wt,initializeFlags:()=>ko,wasmBackend:()=>Gs});var ko,Wt,Gs,Go=M(()=>{"use strict";Te();gr();Ft();Ro();Fo();ko=()=>{(typeof Y.wasm.initTimeout!="number"||Y.wasm.initTimeout<0)&&(Y.wasm.initTimeout=0);let r=Y.wasm.simd;if(typeof r!="boolean"&&r!==void 0&&r!=="fixed"&&r!=="relaxed"&&(console.warn(`Property "env.wasm.simd" is set to unknown value "${r}". Reset it to \`false\` and ignore SIMD feature checking.`),Y.wasm.simd=!1),typeof Y.wasm.proxy!="boolean"&&(Y.wasm.proxy=!1),typeof Y.wasm.trace!="boolean"&&(Y.wasm.trace=!1),typeof Y.wasm.numThreads!="number"||!Number.isInteger(Y.wasm.numThreads)||Y.wasm.numThreads<=0)if(typeof self<"u"&&!self.crossOriginIsolated)Y.wasm.numThreads=1;else{let t=typeof navigator>"u"?or("node:os").cpus().length:navigator.hardwareConcurrency;Y.wasm.numThreads=Math.min(4,Math.ceil((t||1)/2))}},Wt=class{async init(t){ko(),await Io(),await Lo(t)}async createInferenceSessionHandler(t,a){No(a);let u=new kt;return await u.loadModel(t,a),u}async createLoraAdapterHandler(t){let a=new qe;return await a.loadAdapter(t),a}},Gs=new Wt});Te();Te();Te();var Kn="1.31.1";var Hu=cr;{let r=(Go(),ar(Wo)).wasmBackend;et("cpu",r,10),et("wasm",r,10)}Object.defineProperty(Y.versions,"web",{value:Kn,enumerable:!0});return {"InferenceSession":gs,"LoraAdapter":Es,"TRACE":Bn,"TRACE_EVENT_BEGIN":De,"TRACE_EVENT_END":Pe,"TRACE_FUNC_BEGIN":de,"TRACE_FUNC_END":le,"Tensor":pe,"default":Hu,"env":Y,"registerBackend":et};
};

var createVietTiny = function (fetch) {
// Vietnamese and English text -> phonemes for VietTiny-TTS, without the 68 MB sea-g2p library.
// The lexicon (lexicon.txt.gz) is read off sea-g2p (Apache 2.0) and the Vietnamese number and symbol rules imitate it.
// data/vi/g2p.py is the same program in Python: change both, then run data/vi/test_g2p.py.

const DIGIT = ["không", "một", "hai", "ba", "bốn", "năm", "sáu", "bảy", "tám", "chín"];
const LETTER = { a: "a", b: "bê", c: "xê", d: "đê", đ: "đê", e: "e", f: "ép", g: "gờ", h: "hát", i: "i", j: "giây", k: "ca", l: "lờ", m: "mờ", n: "nờ", o: "ô", p: "phê", q: "qui", r: "rờ", s: "ét", t: "tê", u: "u", v: "vê", w: "vê kép", x: "ích", y: "y", z: "dét" };
const EN_LETTER = { a: "ˈeɪ", b: "bˈiː", c: "sˈiː", d: "dˈiː", e: "ˈiː", f: "ˈɛf", g: "dʒˈiː", h: "ˈeɪtʃ", i: "ˈaɪ", j: "dʒˈeɪ", k: "kˈeɪ", l: "ˈɛl", m: "ˈɛm", n: "ˈɛn", o: "ˈoʊ", p: "pˈiː", q: "kjˈuː", r: "ˈɑːɹ", s: "ˈɛs", t: "tˈiː", u: "jˈuː", v: "vˈiː", w: "dˈʌbəljˌuː", x: "ˈɛks", y: "wˈaɪ", z: "zˈiː" };
const UNIT = {
  km: "ki lô mét", m: "mét", cm: "xen ti mét", mm: "mi li mét", kg: "ki lô gam", g: "gam", mg: "mi li gam", l: "lít", ml: "mi li lít", ha: "héc ta",
  "km/h": "ki lô mét trên giờ", "m/s": "mét trên giây", m2: "mét vuông", "m²": "mét vuông", km2: "ki lô mét vuông", "km²": "ki lô mét vuông", m3: "mét khối", "m³": "mét khối",
  "%": "phần trăm", "°c": "độ xê", "°f": "độ ép", "°": "độ", đ: "đồng", "₫": "đồng", vnd: "việt nam đồng", vnđ: "việt nam đồng", $: "§usd", usd: "§usd", "€": "euro", eur: "euro",
  k: "nghìn", tr: "triệu", h: "giờ", p: "phút", s: "giây", gb: "gigabyte", mb: "megabyte", kb: "kilobyte", tb: "terabyte", v: "vôn", "cm²": "xen ti mét vuông", cm2: "xen ti mét vuông", "mm²": "mi li mét vuông", mm2: "mi li mét vuông", "cm³": "xen ti mét khối", cm3: "xen ti mét khối", dm: "đề xi mét", "cm/s": "xen ti mét trên giây", "km/s": "ki lô mét trên giây", "m/phút": "mét trên phút", "mg/ml": "mi li gam trên mi li lít", "mg/l": "mi li gam trên lít", "g/l": "gam trên lít", "mg/kg": "mi li gam trên ki lô gam", "kg/m³": "ki lô gam trên mét khối", "kg/m3": "ki lô gam trên mét khối", "g/cm³": "gam trên xen ti mét khối", kcal: "ki lô ca lo", kv: "ki lô vôn", "mmol/l": "mi li mol trên lít", db: "đề xi ben", "¥": "yên", "₹": "ru pi", "₩": "uôn", "฿": "bạt", w: "oát", kw: "ki lô oát", kwh: "ki lô oát giờ", hz: "héc", mhz: "mê ga héc", ghz: "gi ga héc", hp: "mã lực", "£": "bảng anh", mbps: "megabits per second",
};
const SPELL = { LAN: "lan", NLP: "en eo pi", OEM: "âu i em", UI: "iu ai" };
const ABBR = [
  [/\bTP\.?\s*HCM\b/gi, "thành phố hồ chí minh"], [/\bTP\.\s*(?=\p{Lu})/gu, "thành phố "], [/\bTPHCM\b/g, "thành phố hồ chí minh"], [/\bv\.v\.?/gi, "vân vân"],
  [/\bGS\.\s*TS\.?/g, "giáo sư tiến sĩ "], [/\bPGS\.\s*TS\.?/g, "phó giáo sư tiến sĩ "], [/\bTh\.?S\b\.?/g, "thạc sĩ"], [/\bTS\.\s*(?=\p{Lu})/gu, "tiến sĩ "], [/\bBS\.\s*(?=\p{Lu})/gu, "bác sĩ "],
  [/\bQ\.\s*(?=\d)/g, "quận "], [/\bP\.\s*(?=\d)/g, "phường "], [/\bSĐT\b/g, "số điện thoại"], [/\bzalo\b/gi, "da lô"], [/(?<=\p{Ll})(?=\p{Lu})/gu, " "],
  [/(nghìn|ngàn|triệu|tỷ|tỉ)\s?(?:\$|usd\b)/gi, "$1 đô la"], [/(nghìn|ngàn|triệu|tỷ|tỉ)\s?(?:₫|đ(?!\p{L})|vnđ\b|vnd\b)/giu, "$1 đồng"],
];
const SYMBOL = { "&": " và ", "+": " cộng ", "=": " bằng ", "@": " a còng ", "~": " khoảng ", "≈": " khoảng ", "≥": " lớn hơn hoặc bằng ", "≤": " nhỏ hơn hoặc bằng ", ">": " lớn hơn ", "<": " nhỏ hơn ", "×": " nhân ", "÷": " chia ", "²": " bình phương", "#": " thăng ", "%": " phần trăm ", "±": " cộng trừ " };
const ROMAN = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const IS_ROMAN = "(?=[IVXLCDM])M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})";
// Chemical formulas: "CO₂", "H2SO4"
const FORMULA = /(?<![\w§-])(?=[A-Za-z]*\d)(?:(?:He|Li|Be|Ne|Na|Mg|Al|Si|Cl|Ca|Fe|Cu|Zn|Br|Ag|Au|Hg|Pb|Mn|Cr|Ni|Ti|Ba|Sn|H|B|C|N|O|F|P|S|K|I)\d{0,2}){2,}(?![\w-])/g;
const VI_ROMAN = "[Tt]hế kỷ|[Tt]hế kỉ|[Cc]hương|[Pp]hần|[Tt]ập|[Kk]hóa|[Hh]ạng|[Cc]ấp|[Qq]uý|[Kk]ỳ|[Kk]ì|[Ll]ần|[Vv]ua|[Đđ]ời|[Ll]oại|[Đđ]iều|[Kk]hoản|[Đđ]oạn|[Pp]hụ lục|[Tt]hứ|[Mm]ục";
// Plain replacements, the same list in data/vi/g2p.py
const VI_RULES = [
  [/(?<!\p{L})([Qq]uý) ([IVX]+|\d)\/((?:19|20)\d\d)(?!\d)/gu, "$1 $2 năm $3"],
  [/(\d)\s?o\s?C(?!\p{L})/gu, "$1°C"],
  [/\bNa\s?Cl\b/gu, "nờ a xê lờ"],
  [/(\d+)\/((?:19|20)\d\d)\/(?=\p{Lu}{2})/gu, "$1, $2, "],
  [/NĐ-CP(?!\p{L})/gu, "nghị định chính phủ"],
  [/QĐ-T\s?Tg(?!\p{L})/gu, "quyết định thủ tướng"],
  [/TT-(?=\p{Lu}{2})/gu, "thông tư "],
  [/NQ-(?=\p{Lu}{2})/gu, "nghị quyết "],
  [/(?<!\p{L})([Nn]gày) (\d{1,2})\s?[-–]\s?(?=\d{1,2}\/\d{1,2}(?!\d))/gu, "$1 $2 đến "],
  [/(?<![\d\/.,])(3[01]|[12]\d|0?[1-9])\/(1[0-2]|0?[1-9])\s?[-–]\s?(3[01]|[12]\d|0?[1-9])\/(1[0-2]|0?[1-9])(?![\d\/]|[.,]\d)/gu, "$1 tháng $2 đến $3 tháng $4"],
  [/(?<!\p{L})([Qq]uốc khánh|[Dd]ịp|[Đđ]ường|[Nn]ghỉ lễ|[Nn]ghỉ|[Kk]ỷ niệm|[Hh]ôm) (3[01]|[12]\d|0?[1-9])\/(1[0-2]|0?[1-9])(?![\d\/]|[.,]\d)/gu, "$1 $2 tháng $3"],
  [/-NQ\/(?=\p{Lu}{2})/gu, " nghị quyết "],
  [/(?<!\p{L})([Pp]hút (?:thứ )?\d+(?:\+\d+)?)'/gu, "$1"],
  [/(?<!\p{L})([Kk]ết thúc|[Dd]ẫn(?: trước)?)\s+(\d)\s?[-–]\s?(\d)(?!\d)/gu, "$1 $2 $3"],
  [/(?<![\w-])(\d\d)\s?-?([A-Z]{1,2}\d?)-(\d)(\d)(\d)\.(\d)(\d)(?!\d)/gu, "$1 $2, $3 $4 $5 $6 $7"],
  [/(?<!\p{L})([Tt]hứ) 1(?![\d\/.,:]*\d)/gu, "$1 nhất"],
  [/(?<!\p{L})([Tt]hứ) 4(?![\d\/.,:]*\d)/gu, "$1 tư"],
  [/(?<!\p{L})([Tt]háng \d{1,2}) ((?:19|20)\d\d)(?!\d)/gu, "$1 năm $2"],
  [/(\d)tr(\d)(?![\p{L}\d])/gu, "$1 triệu $2 trăm nghìn"],
  [/(\d)tr(\d{3})(?![\p{L}\d])/gu, "$1 triệu $2 nghìn"],
  [/(nghìn|triệu|tỷ) (?:VND|VNĐ|vnd|vnđ)(?!\p{L})/gu, "$1 đồng"],
  [/(?<![\d.,:])0(\d)(?=\s?h(?![\p{L}\d]))/gu, "$1"],
  [/(\d:\d\d):00(?!\d)/gu, "$1"],
  [/(?<![\d.,])0?(\d{1,2})p0?(\d{1,2})s(?![\p{L}\d])/gu, "$1 phút $2 giây"],
  [/(?<!'[^']*)(\d)'(?![\d\p{L}'])/gu, "$1 phút"],
  [/(\d)\s?oC(?!\p{L})/gu, "$1°C"],
  [/(\d)\s?°\s?K(?!\p{L})/gu, "$1 độ ca"],
  [/(\d[\d.,]*)\s?(\$|€|đ|₫|k|K|tr|[MGk]?[hH]z|cm|mm|kg|g|km|l|ml|m|°C|USD|VNĐ|VND)\s?[-–]\s?(?=\d[\d.,]*\s?\2(?![\p{L}\d]))/gu, "$1$2 đến "],
  [/(\d|\d\s?[cmk]?m)\s?[x×]\s?(?=\d)/gu, "$1 nhân "],
  [/\(\+(\d{1,3})\)\s?/gu, "+$1 "],
  [/(?<!\p{L})([Gg]ọi) (1)(1)([1-9])(?![\d.,]*\d|\s\d)/gu, "$1 1 1 $4"],
  [/#(?=\p{L})/gu, "hashtag "],
  [/√\s?/gu, "căn bậc hai của "],
  [/π/gu, " pi "],
  [/≠/gu, " khác "],
  [/∞/gu, " vô cực "],
];
const EN_RULES = [
  [/(\d\.\d+)\s?s\b/gu, "$1 seconds"],
  [/#(?=[A-Z]{2,}(?![A-Z\d-]))/gu, "hashtag "],
  [/#(?=[A-Za-z][a-z]|\d+[A-Z][a-z])/gu, "hashtag "],
  [/\bSARS-?\s?Co\s?V-?(?=\d)/gu, "sars cov "],
  [/\b([A-Z])\.(\d+)\.(\d+)\.(\d+)\b/gu, "$1 $2 point $3 point $4"],
  [/\b([A-Z]{2,})-(?=\d+\.\d)/gu, "$1 "],
  [/°\s?N(?![A-Za-z])/gu, "° north"],
  [/°\s?S(?![A-Za-z])/gu, "° south"],
  [/°\s?E(?![A-Za-z])/gu, "° east"],
  [/°\s?W(?![A-Za-z])/gu, "° west"],
  [/\bv(?=\d+\.\d)/gu, "version "],
  [/¥\s?(\d[\d,]*(?:\.\d+)?(?:\s?(?:thousand|million|billion|trillion))?)/gu, "$1 yen"],
  [/₹\s?(\d[\d,]*(?:\.\d+)?(?:\s?(?:thousand|million|billion|trillion))?)/gu, "$1 rupees"],
  [/₩\s?(\d[\d,]*(?:\.\d+)?(?:\s?(?:thousand|million|billion|trillion))?)/gu, "$1 won"],
  [/₫\s?(\d[\d,]*(?:\.\d+)?(?:\s?(?:thousand|million|billion|trillion))?)/gu, "$1 dong"],
  [/√\s?/gu, "square root of "],
  [/π/gu, " pi "],
  [/[Δ∆]\s?/gu, "delta "],
  [/≠/gu, " is not equal to "],
  [/∞/gu, " infinity "],
  [/A♯/gu, "§a sharp"],
  [/A♭/gu, "§a flat"],
  [/♯/gu, " sharp "],
  [/♭/gu, " flat "],
  [/\b(\d{4})\/(\d{2})\/(\d{2})\b/gu, "$1-$2-$3"],
  [/(?<![\d-])(\d{1,2})-(\d{1,2})-((?:1[6-9]|20)\d\d)(?![\d-])/gu, "$1/$2/$3"],
  [/(?<![\d\/])(\d{1,2}\/\d{1,2})\/([0-3]\d)(?![\d\/])/gu, "$1/20$2"],
  [/(?<![\d\/])(\d{1,2}\/\d{1,2})\/([4-9]\d)(?![\d\/])/gu, "$1/19$2"],
  [/\b12:00 noon\b/gu, "12 noon"],
  [/(\d:\d\d):00(?!\d)/gu, "$1"],
  [/(\d\.\d+):(\d+)/gu, "$1 to $2"],
  [/\b([Dd]ial|[Cc]all|[Tt]ext) (9)(1)(1)(?!\d)/gu, "$1 nine one one"],
  [/\b([Dd]ial|[Cc]all) 112(?!\d)/gu, "$1 one one two"],
  [/\b([Dd]ial|[Cc]all) 999(?!\d)/gu, "$1 nine nine nine"],
  [/& Co\b\.?/gu, "and Company"],
  [/\bApt\b\.?(?=\s?#?\d)/gu, "Apartment"],
  [/\bBldg\b\.?(?=\s?#?\d)/gu, "Building"],
  [/\bRm\b\.?(?=\s?#?\d)/gu, "Room"],
  [/\bSte\b\.?(?=\s?#?\d)/gu, "Suite"],
  [/(\d)\s?×\s?(\d[\d,.]*\d|\d)(?= (?:is|equals|gives|makes)\b)/gu, "$1 times $2"],
  [/\bNa\s?Cl\b/gu, "§nacl"],
  [/\bHCl\b/gu, "§hcl"],
  [/\bNa\s?OH\b/gu, "§naoh"],
];
const apply = (rules, s) => rules.reduce((t, [a, b]) => t.replace(a, b), s);
/** H₂O -> H2O; a written § would be taken for our own mark. */
const lowDigits = (s) => s.replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080));
const L = "\\p{L}";

const digits = (s) => [...s].map((c) => DIGIT[c]).join(" ");

function below1000(n, full) {
  const h = Math.floor(n / 100), t = Math.floor(n / 10) % 10, u = n % 10, out = [];
  if (h || full) out.push(DIGIT[h], "trăm");
  if (t > 1) out.push(DIGIT[t], "mươi");
  else if (t === 1) out.push("mười");
  else if (u && (h || full)) out.push("lẻ");
  if (u) out.push(u === 1 && t > 1 ? "mốt" : u === 5 && t ? "lăm" : DIGIT[u]);
  return out.join(" ");
}

/** Digit string -> words: 2026 -> "hai nghìn không trăm hai mươi sáu". */
function integer(s) {
  if (s.length > 15) return digits(s);
  let n = Number(s);
  if (!n) return DIGIT[0];
  const names = ["", "nghìn", "triệu", "tỷ", "nghìn tỷ"], g = [];
  for (; n; n = Math.floor(n / 1000)) g.push(n % 1000);
  const out = [];
  for (let i = g.length - 1; i >= 0; i--) if (g[i]) out.push(below1000(g[i], i < g.length - 1), names[i]);
  return out.filter(Boolean).join(" ");
}

// A bare run of digits: phone numbers and codes are read digit by digit.
const plain = (s) => (s.length > 1 && s[0] === "0") || (s.length > 6 && !/000$/.test(s)) ? digits(s) : integer(s);
const fraction = (s) => (/^[1-9]\d$/.test(s) ? (s[1] === "0" ? digits(s) : `${DIGIT[s[0]]} ${s[1] === "5" ? "lăm" : s[1] === "1" && s[0] > 1 ? "mốt" : s[1] === "4" && s[0] > 1 ? "tư" : DIGIT[s[1]]}`) : digits(s));

const NUM = "\\d+(?:\\.\\d{3})+(?:,\\d+)?(?![\\d])|\\d+(?:,\\d{3}){2,}(?!\\d)|\\d+,000(?!\\d)|\\d+[.,]\\d+|\\d+";
function number(s) {
  if (/^\d+(\.\d{3})+(,\d+)?$/.test(s) && !/^0\d/.test(s)) {
    const [a, b] = s.split(",");
    return integer(a.replace(/\./g, "")) + (b ? " phẩy " + digits(b) : "");
  }
  if (/^\d+(,\d{3}){2,}$/.test(s) || /^[1-9]\d*,000$/.test(s)) return integer(s.replace(/,/g, ""));
  const m = /^(\d+)([.,])(\d+)$/.exec(s);
  if (m) return `${plain(m[1])} ${m[2] === "," ? "phẩy" : "chấm"} ${digits(m[3])}`;
  return /\./.test(s) ? digits(s.replace(/\./g, "")) : plain(s);
}

const day = (s) => integer(s), okDate = (d, m) => +d >= 1 && +d <= 31 && +m >= 1 && +m <= 12;
const roman = (s) => [...s].reduce((t, c, i) => t + (ROMAN[c] < (ROMAN[s[i + 1]] || 0) ? -ROMAN[c] : ROMAN[c]), 0);

const tidy = (s) =>
  s.replace(/\s+/g, " ").replace(/\s+([,.?!])/g, "$1").replace(/([,.?!])(?=[^\s,.?!])/g, "$1 ").replace(/([,.?!])(?:\s*[,.?!])+/g, (x) => (/\?/.test(x) ? "?" : /!/.test(x) ? "!" : /\./.test(x) ? "." : ",")).replace(/^[\s,.?!]+|[\s,]+$/g, "");

/** Fractions, codes, phone numbers, versions, scores, Roman numbers -> forms the rules below read well. */
function vietnameseForms(s) {
  const part = (a, b) => `${number(a)} phần ${b === "4" ? "tư" : integer(b)}`;
  s = apply(VI_RULES, s).replace(PRICE, (_, a, b) => `${a} một ${UNIT[b] || b}`);
  s = s.replace(NUMERAL_UP, (x, a, n) => (/^[LCDM]$/.test(n) ? x : `${a} ${integer(String(roman(n)))}`)).replace(NUMERAL_LOW, (_, a, n) => `${a} ${integer(String(roman(n.toUpperCase())))}`);
  s = s.replace(/(?<!\p{L})([Nn]ăm) (M[MDCLXVI]*)(?![\p{L}\d])/gu, (x, a, n) => (n.length > 1 ? `${a} ${integer(String(roman(n)))}` : x));
  s = s.replace(/(?<![\d/.,]|\d )([1-9])\/([2-9]|10)\s?(kg|g|m|l|cm|km|lít|tấn|cốc|chén|muỗng|thìa|gói|quả|trái|ổ|ly|giờ|tiếng|số|dân số|diện tích|chặng|quãng)(?!\p{L})/gu, (x, a, b, u) => (+a < +b ? `${part(a, b)} ${UNIT[u] || u}` : x));
  s = s.replace(/(?<![\d/.,])(\d+) ([1-9])\/([2-9])(?![\d/])/g, (x, n, a, b) => (+a < +b ? `${n} và ${part(a, b)}` : x));
  s = s.replace(/(?<!\p{L})([Nn]gày|[Mm]ùng) (\d{1,2})-(\d{1,2})(?![\d/-])/gu, (x, p, d, m) => (+d > +m && okDate(d, m) ? `${p} ${integer(d)} tháng ${integer(m)}` : x));
  s = s.replace(/(?<![\d.,+-])0\d+(?:[.-]\d+)+(?![.,-]?\d)/g, (x) => (x.replace(/[.-]/g, "").length > 7 && !/^\d\d[.-]\d\d[.-]\d{4}$/.test(x) ? x.split(/[.-]/).map(digits).join(", ") : x));
  s = s.replace(/(?<!\p{L})((?:OTP|PIN|[Mm]ã(?: \p{L}+)?|[Mm]ật khẩu|STK|[Tt]ài khoản|CCCD|CMND)(?: số)?(?: của (?:bạn|anh|chị|em|mình|tôi|quý khách))?(?: là|:)? ?)(\d{4,})(?![.,-]?\d)/gu, (_, a, n) => a + digits(n));
  s = s.replace(/(\d)\s?½/g, "$1 rưỡi").replace(/(\d+)?\s?([½⅓⅔¼¾⅛])/g, (_, n, f) => (n ? `${n} và ${VI_FRACTION[f]}` : " " + VI_FRACTION[f]));
  s = s.replace(/(?<!\p{L})([Kk]hoảng|[Gg]ần|[Hh]ơn|[Cc]hiếm|[Bb]ằng|[Cc]òn|[Đđ]ược|[Mm]ất|[Gg]iảm|[Tt]ăng|[Hh]ết|[Tt]hêm|[Cc]hỉ|[Dd]ùng)\s+([1-9])\/([2-8])(?![\d/])/gu, (x, a, b, c) => (+b < +c ? `${a} ${part(b, c)}` : x));
  s = s.replace(/\b([2-6])G\b/g, "$1 gờ").replace(/(?<!\d)(\d{1,2}(?::\d\d|\s?h(?:\d\d)?))\s?[-–—]\s?(?=\d{1,2}(?::\d\d|\s?h))/g, "$1 đến ").replace(/(?<![\d:.])(\d+):(\d)(?![\d:])/g, "$1 $2");
  s = s.replace(/(?<!\p{L})([Tt][ỉỷ] số(?: là)?|[Tt]hắng|[Tt]hua|[Hh]òa)\s+(\d{1,2})\s?[-–]\s?(?=\d{1,2}(?!\d))/gu, "$1 $2 ");

  // Codes: "INV-2026-144", "TK-30977"; but "A1-A5" is a range
  s = s.replace(/\b([A-Z])(\d+)\s?[-–]\s?\1(\d+)\b/g, "$1$2 đến $1$3");
  s = s.replace(/(?<![\p{L}\w§-])(?=[A-Z\d-]*[A-Z])(?=[A-Z\d-]*\d)[A-Z\d]+(?:-[A-Z\d]+)+(?![\p{L}\w-]|[.,]\d)/gu, (c) =>
    c.match(/[A-Z]+|\d+/g).map((x) => (!/\d/.test(x) || /^(?:19|20)\d\d$|^[1-9]\d?$|^[1-9]\d*00$/.test(x) ? x : digits(x))).join(" "));

  // Versions, "#4471", phone numbers in groups
  s = s.replace(/(?<![\d.,])\d+(?:\.\d+){2,}(?![\d,]*\d)/g, (x) =>
    /^\d{1,3}(?:\.\d{3})+$|^\d{1,2}\.\d{1,2}\.\d{4}$/.test(x) ? x : " " + x.split(".").map((y) => (y.length > 2 || y[0] === "0" ? digits(y) : y)).join(" chấm "));
  s = s.replace(/#(\d+(?:-\d+)*)(?!\d)/g, (_, n) => "số " + n.split("-").map((x) => (x.length > 3 || x[0] === "0" || n.includes("-") ? digits(x) : x)).join(", "));
  s = s.replace(/(?<![\d.,$€£:/-])\+?\d+(?: \d+)+(?![.,:/-]?\d|\s?%)/g, (x) => {
    const g = x.replace(/^\+/, "").split(" ");
    return g.join("").length < 8 || !/^[0+]/.test(x) ? x : (x[0] === "+" ? "cộng " : "") + g.map(digits).join(", ");
  });
  return s.replace(NUMERAL, (_, a, n) => `${a} ${integer(String(roman(n)))}`);
}

/** Written text -> words and , . ? ! only. "§usd" marks English letter names. */
function normalize(text, caps = new Map(), known = new Map()) {
  let s = text.normalize("NFC").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/[’‘]/g, "'").replace(/[\r\n]+/g, ". ");
  s = lowDigits(s).replace(/§/g, " mục ").replace(/https?:\/\//gi, "").replace(/(?<=\d)\s?mV(?!\p{L})/gu, " mi li vôn").replace(/(?<=\d)\s?mA(?!\p{L})/gu, " mi li am pe");
  s = s.replace(FILE, (_, a, x) => a.replace(/[_-]/g, " ").replace(/@/g, " a còng ").replace(/\//g, " trên ") + " chấm " + (/^j.*g$/i.test(x) ? "§jpg" : EN_FILE[x.toLowerCase()]));
  s = s.replace(/(?<=\d)\s?mAh\b/g, " mi li am pe giờ").replace(/\b[\w.+-]+@[\w-]+(\.[\w-]+)+/g, (x) => x.replace("@", " a còng ").replace(/\./g, " chấm ").replace(/[_+-]/g, " "));
  s = s.replace(/\b(?:[a-z0-9-]+\.)+(?:com|vn|org|net|io|edu|gov|co)\b(\/[\w/.-]*)?/gi, (x) => x.replace(/\/$/, "").replace(/\./g, " chấm ").replace(/\//g, " trên ").replace(/-/g, " "));
  s = s.replace(FORMULA, (x) => x.match(/[A-Za-z]|\d+/g).map((c) => LETTER[c.toLowerCase()] || c).join(" "));
  for (const [a, b] of ABBR) s = s.replace(a, b);
  // Our own name: spelled in Vietnamese syllables, because the English ones run together
  s = s.replace(/\bviet\s?tiny(?:([\s-]?tts)\b|\b)/gi, (_, tts) => (tts ? "việt tai ni, ti ti ét" : "việt tai ni"));
  // Letters that run together when read in English: a short pause before the "TTS" of a name, and Vietnamese syllables
  s = s.replace(/(?<=\p{L})-tts\b/giu, ", TTS").replace(/(?<=[^\s.!?:]\s+)(\p{Lu}\p{L}*\p{Ll}) TTS\b/gu, "$1, TTS");
  s = s.replace(/\b(?:LAN|NLP|OEM|UI)\b/g, (w) => SPELL[w]);
  s = s.replace(/\bVN-?(?=\d)/g, "§vn "); // flight VN-215, not the country
  s = vietnameseForms(s);

  // Dates
  s = s.replace(/(ngày\s+)?\b(\d{1,2})([/.-])(\d{1,2})\3(\d{4})\b/giu, (x, p, d, _, m, y) => (okDate(d, m) ? `ngày ${day(d)} tháng ${day(m)} năm ${integer(y)}` : x));
  s = s.replace(/(ngày\s+)?\b(\d{4})-(\d{1,2})-(\d{1,2})\b/giu, (x, p, y, m, d) => (okDate(d, m) ? `ngày ${day(d)} tháng ${day(m)} năm ${integer(y)}` : x));
  s = s.replace(/(tháng\s+|quý\s+)?(?<![\d/])(\d{1,2})\/(\d{4})\b/giu, (x, p, m, y) => (+m >= 1 && +m <= 12 ? `${p || "tháng "}${day(m)} năm ${integer(y)}` : x));
  s = s.replace(/((?:ngày|mùng|hôm nay|hôm qua|ngày mai|sáng|trưa|chiều|tối|đêm|sáng nay|chiều nay|tối nay|rằm|lễ|từ|đến|trước|sau|chủ nhật|thứ (?:hai|ba|tư|năm|sáu|bảy|\d)),?\s+|\()?(?<![\d/.,])(\d{1,2})\/(\d{1,2})(?![\d/])/giu, (x, p, d, m) =>
    okDate(d, m) && x !== "24/7" && (p || (+d > 12 && !(d === "24" && m === "7"))) ? `${p || ""}${day(d)} tháng ${day(m)}` : `${p || ""}${plain(d)} trên ${plain(m)}`);

  // Times
  s = s.replace(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/g, (x, h, m, c) => (+h < 25 && +m < 60 ? `${integer(h)} giờ ${integer(m)} phút${c ? ` ${integer(c)} giây` : ""}` : x));
  s = s.replace(/\b(\d{1,2})\s?[hg](\d{2})(?:\s?(?:p|ph|phút))?(?![\p{L}\d])/giu, (_, h, m) => `${integer(h)} giờ ${integer(m)} phút`);

  // A.R.G.U.S. -> ARGUS; groups like 505-127-5223 are numbers to dial, not ranges
  s = s.replace(/(?<![\p{L}.])(?:\p{Lu}\.){2,}\p{Lu}?(?!\p{L})/gu, (x) => x.replace(/\./g, "") + (/\.$/.test(x) ? " " : ""));
  s = s.replace(/(?<![\d.,])\d+(?:-\d+){2,}(?![.,]?\d)/g, (x) => x.split("-").map(digits).join(", "));

  // Money before the number, ranges, minus, metres written 1m75
  s = s.replace(new RegExp(`([$€£])\\s?(${NUM})(\\s?(?:nghìn|ngàn|triệu|tỷ|tỉ))?`, "g"), (_, c, n, k) => (k ? `${n}${k} ${c === "$" ? "đô la" : c === "€" ? "euro" : "bảng anh"}` : `${n} ${c}`));
  s = s.replace(/\b(\d)m(\d{1,2})\b(?!\s?[²2])/g, (x, a, b) => (/^[23]$/.test(b) ? x : `${DIGIT[a]} mét ${b.length === 1 ? DIGIT[b] : integer(b)}`));
  s = s.replace(/(?<![\d.])(\d{4})[ -](\d{4})(?!\.?\d)/g, (x, a, b) => (/^1[89]00$/.test(a) && !(+b > 1899 && +b < 2101) ? `${digits(a)} ${digits(b)}` : x));
  s = s.replace(/(?<![\d.])(0\d{2,3})[ .-](\d{3})[ .-](\d{3,4})(?!\.?\d)/g, (_, a, b, c) => `${digits(a)}, ${digits(b)}, ${digits(c)}`);
  s = s.replace(/(\d)\s[-−]\s(?=\d[\d.,]*\s?=)/g, "$1 trừ ");
  s = s.replace(/(\d(?:[\d.,]*\d)?\s?(?:%|h|k|km|kg|g|m|cm|đ|tr|triệu|tỷ)?)\s?[-–—]\s?(?=\d)/gu, "$1 đến ");
  s = s.replace(/(^|[\s(])[-−](?=\d)/g, "$1âm ").replace(/\+(?=\d{8})/g, " cộng ");

  // Numbers with units, then the rest
  const unit = Object.keys(UNIT).sort((a, b) => b.length - a.length).map((u) => u.replace(/[$/]/g, "\\$&")).join("|");
  s = s.replace(new RegExp(`(${NUM})(\\s?)(${unit})(?![\\p{L}\\d²³])`, "giu"), (x, n, gap, u) => {
    const v = UNIT[u.toLowerCase()];
    // "5 K" or "2 s" with a space is more often a letter than a unit
    if (gap && u.length === 1 && /[a-z]/i.test(u) && !/[mgl]/.test(u)) return `${number(n)} ${u}`;
    return ` ${number(n)} ${v} `;
  });
  s = s.replace(/(?<!\p{L})([Tt]hứ|[Tt]hế kỷ|[Cc]hương|[Pp]hần|[Tt]ập|[Kk]hóa|[Hh]ạng|[Cc]ấp|[Qq]uý|[Kk]ỳ|[Ll]ần|[Vv]ua|[Đđ]ời|[Ll]oại|[Đđ]iều)\s+([IVXL]+)(?!\p{L})/gu, (_, p, r) => `${p} ${integer(String(roman(r)))}`);
  s = s.replace(new RegExp(`(?<=${L})(?=\\d)|(?<=\\d)(?=${L})`, "gu"), " ");
  s = s.replace(new RegExp(NUM, "g"), (n) => ` ${number(n)} `);

  // Symbols and punctuation
  s = s.replace(/(?<=\p{L})\/(?=\p{L})/gu, " ").replace(/[ \t]x[ \t](?=(?:một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười)\b)/gu, " nhân ");
  s = s.replace(/\*+|_+/g, " ").replace(/[&+=@~≈≥≤><×÷²#%±]/g, (c) => SYMBOL[c]).replace(/\//g, " trên ");
  s = s.replace(/\s[-–—]+\s/g, ", ").replace(/[-–—]/g, " ").replace(/(?<!\p{L})'|'(?!\p{L})/gu, " ").replace(/…|\.{2,}/g, ".").replace(/[;:()[\]{}]/g, ",").replace(/[^\p{L}\p{M}\s,.?!§']/gu, " ");

  // Capitals: abbreviations unless the whole text is in capitals
  const shout = !/\p{Ll}/u.test(text) && /\p{Lu}{2,}\s+\p{Lu}{2,}/u.test(text);
  s = s.replace(new RegExp(`(?<![${L}§])\\p{Lu}{2,}(?!${L})`, "gu"), (w) => {
    const low = w.toLowerCase(), c = caps.get(w);
    if (shout || !/^[A-ZĐ]+$/.test(w)) return low;
    if (c === "*") return "§" + low;
    if (c && c !== "=") return c;
    if (c === "=" || (w.length > 3 && known.has(low))) return low;
    return [...low].map((x) => LETTER[x]).join(" ");
  });
  s = s.toLowerCase();
  s = s.replace(new RegExp(`(?<![${L}§'])[bcdfghjklmnpqrstvwxzđ](?![${L}'])`, "gu"), (c) => LETTER[c]);
  return tidy(s);
}

// ---- English sentences ----
const EN_ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const EN_TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const EN_ORD = { one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth" };
const EN_TITLE = { Mr: "mister", Mrs: "missus", Ms: "miss", Dr: "doctor", Prof: "professor", Capt: "captain", Lt: "lieutenant", Sgt: "sergeant", St: "saint", vs: "versus", Jr: "junior", Sr: "senior" };
const EN_UNIT = {
  "km/h": "kilometer per hour", mph: "mile per hour", km: "kilometer", cm: "centimeter", mm: "millimeter", m: "meter", kg: "kilogram", g: "gram", mg: "milligram",
  lb: "pound", lbs: "pound", ft: "foot", ml: "milliliter", l: "liter", gb: "gigabyte", mb: "megabyte", kb: "kilobyte", tb: "terabyte", hz: "hertz", mhz: "megahertz",
  nm: "nanometer", "µm": "micrometer", "μm": "micrometer", kpa: "kilopascal", mpa: "megapascal", hpa: "hectopascal", kv: "kilovolt", mv: "millivolt", ma: "milliamp", gw: "gigawatt", cal: "calorie", kcal: "kilocalorie", "mmol/l": "millimole per liter", ppm: "part per million", "g/cm³": "gram per cubic centimeter", "g/cm3": "gram per cubic centimeter", "kg/m³": "kilogram per cubic meter", "kg/m3": "kilogram per cubic meter", "mg/l": "milligram per liter", "m/s²": "meter per second squared", "cm³": "cubic centimeter", cm3: "cubic centimeter", cm2: "square centimeter", "mg/kg": "milligram per kilogram", "l/min": "liter per minute",
  ghz: "gigahertz", kw: "kilowatt", hrs: "hour", hr: "hour", min: "minute", sec: "second", h: "hour", ms: "millisecond", kwh: "kilowatt hour", wh: "watt hour",
  mah: "milliamp hour", w: "watt", mw: "megawatt", v: "volt", db: "decibel", ha: "hectare", oz: "ounce", yd: "yard", mi: "mile", tsp: "teaspoon", tbsp: "tablespoon",
  hp: "horsepower", rpm: "revolution per minute", fps: "frame per second", mbps: "megabit per second", gbps: "gigabit per second", "m²": "square meter", m2: "square meter",
  "km²": "square kilometer", km2: "square kilometer", "cm²": "square centimeter", "sq ft": "square foot", "m³": "cubic meter", m3: "cubic meter",
  "m/s": "meter per second", "°c": "degree celsius", "°f": "degree fahrenheit", "°": "degree", "%": "percent",
};
const EN_SYMBOL = {
  "&": " and ", "+": " plus ", "=": " equals ", "@": " at ", "~": " about ", "≈": " about ", ">": " greater than ", "<": " less than ", "×": " times ",
  "÷": " divided by ", "#": " number ", "%": " percent ", "/": " slash ", "±": " plus or minus ", "≥": " greater than or equal to ", "≤": " less than or equal to ", "²": " squared ", "³": " cubed ",
};
// Written short forms: the second group only when the sentence goes on ("max. 5", not "I met Max.")
const EN_SHORT = { rm: "room",
  approx: "approximately", dept: "department", ave: "avenue", blvd: "boulevard", rd: "road", ln: "lane", govt: "government",
};
const EN_SHORT_MID = {
  max: "maximum", min: "minimum", est: "estimated", ref: "reference", vol: "volume", tel: "telephone", ext: "extension", fig: "figure", incl: "including",
  avg: "average", qty: "quantity", misc: "miscellaneous", etc: "et cetera", vs: "versus", fl: "floor", inc: "incorporated", ltd: "limited", corp: "corporation",
};
const EN_NAME = {
  Mt: "Mount", Ft: "Fort", Rev: "Reverend", Gov: "Governor", Sen: "Senator", Gen: "General", Pres: "President",
};
const EN_DAY = {
  Mon: "Monday", Tue: "Tuesday", Tues: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Thur: "Thursday", Thurs: "Thursday", Fri: "Friday",
};
const EN_FRACTION = {
  "½": "a half", "⅓": "one third", "⅔": "two thirds", "¼": "a quarter", "¾": "three quarters", "⅛": "one eighth", "1/2": "a half", "1/3": "one third",
  "2/3": "two thirds", "1/4": "a quarter", "3/4": "three quarters",
};
const EN_FILE = {
  pdf: "§pdf", png: "§png", jpg: "jay peg", jpeg: "jay peg", gif: "gif", zip: "zip", txt: "text", csv: "§csv", docx: "dock §x", doc: "dock", xlsx: "§xlsx", xls: "§xls",
  pptx: "§pptx", exe: "§exe", mp3: "§mp three", mp4: "§mp four", wav: "wave", html: "§html", json: "jason", xml: "§xml", js: "§js", py: "§py", conf: "conf", md: "§md",
};
const VI_FRACTION = {
  "½": "một phần hai", "⅓": "một phần ba", "⅔": "hai phần ba", "¼": "một phần tư", "¾": "ba phần tư", "⅛": "một phần tám", "1/2": "một phần hai", "1/3": "một phần ba", "2/3": "hai phần ba",
  "1/4": "một phần tư", "3/4": "ba phần tư",
};
const KINGS = /^(?:King|Queen|Pope|Henry|Elizabeth|Louis|Charles|George|Edward|James|William|Richard|Philip|Napoleon|John|Paul|Benedict|Pius|Catherine|Francis|Leo|Frederick|Nicholas|Peter)$/;
// A lone word with numbers ("Confirmed: 14:30") that Vietnamese writers do not use this way
const EN_ALONE = /^(?:arrival|arrives|balance|departs|departure|due|gate|noted|open|paid|ready|room|score|yes)$/;
const MONTHS = "January February March April May June July August September October November December".split(" ");
const EN_SMALL = "in|on|at|to|of|is|it|be|we|he|me|my|by|do|go|if|no|or|so|up|us|an|as|am|the|and|not|you|all|new|now|for|but|are|was|has|had|can|get|out|see|who|why|how|yes|oh|ok|pin";

const enDigits = (s) => [...s].map((c) => EN_ONES[c]).join(" ");
function enInteger(s) {
  if (s.length > 15) return enDigits(s);
  let n = Number(s);
  if (!n) return "zero";
  const names = ["", "thousand", "million", "billion", "trillion"], g = [];
  for (; n; n = Math.floor(n / 1000)) g.push(n % 1000);
  const out = [];
  for (let i = g.length - 1; i >= 0; i--) {
    const h = Math.floor(g[i] / 100), r = g[i] % 100;
    if (!g[i]) continue;
    if (h) out.push(EN_ONES[h], "hundred");
    if (r >= 20) out.push(EN_TENS[Math.floor(r / 10)]);
    if (r && (r < 20 || r % 10)) out.push(EN_ONES[r < 20 ? r : r % 10]);
    out.push(names[i]);
  }
  return out.filter(Boolean).join(" ");
}
const enOrdinal = (s) => enInteger(s).replace(/\w+$/, (w) => EN_ORD[w] || (/y$/.test(w) ? w.slice(0, -1) + "ieth" : w + "th"));
function enYear(s) {
  const a = +s.slice(0, 2), b = +s.slice(2);
  if (a === 20 && b < 10) return enInteger(s);
  return `${enInteger(String(a))} ${b === 0 ? "hundred" : b < 10 ? `oh ${EN_ONES[b]}` : enInteger(String(b))}`;
}
const enPlural = (w) => (/foot$/.test(w) ? w.replace(/foot$/, "feet") : / (?!per )/.test(w.replace(/^degree /, "")) && !/^\w+ per /.test(w) ? w + "s" : /hertz$|percent$|horsepower$/.test(w) ? w : w.replace(/^(\w+)(.*)$/, "$1s$2"));
const EN_NUM = "\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+\\.\\d+|\\d+";
function enNumber(s) {
  const [a, b] = s.replace(/,/g, "").split(".");
  const i = (a.length > 1 && a[0] === "0") || (a.length > 6 && s === a) ? enDigits(a) : enInteger(a);
  return b ? `${i} point ${enDigits(b)}` : i;
}

const either = (d) => Object.keys(d).sort((a, b) => b.length - a.length).map((k) => `[${k[0].toUpperCase()}${k[0]}]${k.slice(1)}`).join("|");
const GO = "(?=\\s+[\\p{Ll}\\d])";
const SHORT = new RegExp(`\\b(${either(EN_SHORT)})\\.${GO}`, "gu"), SHORT_MID = new RegExp(`\\b(${either(EN_SHORT_MID)})\\.${GO}`, "gu");
const NAME = new RegExp(`\\b(${Object.keys(EN_NAME).join("|")})\\.\\s+(?=[A-Z][a-z])`, "g"), DAY = new RegExp(`\\b(${Object.keys(EN_DAY).join("|")})\\.(\\s+[\\p{Ll}\\d]|,|\\s*$)`, "gu");
const FILE = new RegExp(`([\\w@/-]*\\w)\\.(${Object.keys(EN_FILE).sort((a, b) => b.length - a.length).join("|")})(?![\\w/])`, "gi");
const NUMERAL = new RegExp(`\\b(${KINGS.source.slice(4, -2)}|[Cc]hiến|[Gg]iai đoạn|[Vv]ùng|[Nn]hóm|[Mm]ục) ([IVX]+)(?![\\p{L}\\d])`, "gu"), WEEK = { ...EN_DAY, Sat: "Saturday", Sun: "Sunday" };
const PRICE = /(đ|₫|k|K|\$|€|VND|VNĐ|đồng|nghìn|ngàn|triệu|tr|USD)\/(kg|g|h|giờ|km|m²|m2|lít|l|người|tháng|ngày|năm|tuần|đêm|cái|chiếc|hộp|ly|suất|lượt|buổi|khóa|tiếng|phút|gói|chai|con|cuốn|vé|phần|bộ|đôi|căn|phòng)(?!\p{L})/gu;
const NUMERAL_UP = new RegExp(`(?<!\\p{L})(${VI_ROMAN})\\s+(${IS_ROMAN})(?![\\p{L}\\d])`, "gu"), NUMERAL_LOW = new RegExp(`(?<!\\p{L})(${VI_ROMAN})\\s+(?!(?:vi|xi)(?!\\p{L}))([ivx]{2,})(?![\\p{L}\\d])`, "gu");
const DAYS = new RegExp(`\\b(${Object.keys(WEEK).join("|")})\\.?\\s?[-–]\\s?(${Object.keys(WEEK).join("|")})\\b\\.?`, "g");

/** "Room no. 7", "approx. 20", "Mt. Everest": written out before the text is cut into sentences at the full stops. */
function expandShort(s) {
  s = s.replace(/\b[Rr]ef\.\s?no\b\.?/g, "reference number").replace(/\b([Nn])o(s?)\.\s?(?=\d)/g, "$1umber$2 ").replace(/\be\.g\.,?/gi, "for example,").replace(/\bi\.e\.,?/gi, "that is,");
  s = s.replace(/(\d\s?)([ap])\.m\.(?=\s+(?:[\p{Ll}\d]|[A-Z]{2,4}\b|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day))/gu, "$1$2m").replace(/(\d\s?)in\.(?=\s+[\p{Ll}\d])/gu, "$1inches");
  s = s.replace(/(\d\s?)(min|sec|hrs?|ft|lbs?|oz|yd)\.(?=\s+[\p{Ll}\d])/gu, "$1$2").replace(/\b[Ee]st\.\s(?=\d{4}\b)/g, "established ");
  s = s.replace(SHORT, (_, a) => EN_SHORT[a.toLowerCase()]).replace(SHORT_MID, (_, a) => EN_SHORT_MID[a.toLowerCase()]);
  s = s.replace(NAME, (_, a) => EN_NAME[a] + " ").replace(DAYS, (_, a, b) => `${WEEK[a]} to ${WEEK[b]}`).replace(DAY, (_, a, b) => EN_DAY[a] + (b.trim() ? b : "."));
  s = s.replace(/\b([A-Z][a-z]+) v\.\s+(?=[A-Z])/g, "$1 versus ");
  s = s.replace(/\b(Jan|Feb|Aug|Sept?|Oct|Nov|Dec)\.(?=\s*$|,)|(?<=\d(?:st|nd|rd|th)? )(Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec)\b\.?(?=\s\d{4}|[.,]|\s*$)/g, (x, a, b) =>
    MONTHS.find((m) => m.startsWith((a || b).slice(0, 3))) + (/\.$/.test(x) ? "." : ""));
  s = s.replace(/\b(Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec)\b\.?\s+(?=\d)/g, (_, a) => MONTHS.find((x) => x.startsWith(a.slice(0, 3))) + " ");
  s = s.replace(/\b(?!(?:The|At|In|On|To|From|Of|And|Near|Visit|By|For|With|Like)\b)([A-Z][a-z]+) (St|Dr)\.(?=\s+[A-Z]|\s*$)/g, (x, a, b, at, all) =>
    b === "St" || !all.slice(at + x.length).trim() ? `${a} ${b === "St" ? "Street" : "Drive"}.` : x);
  return s.replace(/(?<![A-Za-z.])((?:[A-Z]\.){2,})(?=\s+[\p{Ll}\d])/gu, (_, a) => a.replace(/\./g, ""));
}

function enFraction(x, a, b, of = false) {
  if (EN_FRACTION[x]) return EN_FRACTION[x];
  if (+a > 0 && +a < +b && +b === 10 && !of) return `${a} out of 10`;
  if (a === b && a.length === 1) return a === "4" ? `${a} ${b}` : `${a} out of ${b}`;
  return +a > 0 && +a < +b && (+b < 11 || /^(?:12|16|20|32|64)$/.test(b)) && b[0] !== "0" ? `${enInteger(a)} ${enOrdinal(b)}${+a === 1 ? "" : "s"}` : x;
}

/** Dates without a year, codes, phone numbers, fractions, sizes, Roman numbers -> forms the rules below read well. */
function englishForms(s, caps, known) {
  s = apply(EN_RULES, s).replace(FORMULA, (x) => x.match(/[A-Za-z]+|\d+/g).map((c) => (/\d/.test(c) ? c : "§" + c.toLowerCase())).join(" "));
  s = s.replace(new RegExp(`(?<![\\d:.,$€£/-])([1-9]|[12]\\d|3[01]) (${MONTHS.join("|")})\\b`, "g"), (_, d, m) => `${enOrdinal(d)} ${m}`);
  const whole = new RegExp(`^${IS_ROMAN}$`);
  s = s.replace(/\b(M[MDCLXVI]{3,})\b/g, (x) => (whole.test(x) && roman(x) >= 1500 && roman(x) < 2100 ? enYear(String(roman(x))) : x));
  s = s.replace(/(?<!\p{L})([IVX]+)(?= (?:century|centuries|dynasty)\b)/gu, (x) => enOrdinal(String(roman(x))));
  s = s.replace(/(?<![\p{L}-])(?=[IVX]{3})(X{0,3}(?:IX|IV|V?I{0,3}))(?![\p{L}\d'-])/gu, (x, a, at, all) => (/^[A-Z][a-z]+$/.test(all.slice(0, at).split(" ").at(-2) || "") ? x : enInteger(String(roman(x)))));
  s = s.replace(/\b([A-Z])\/([A-Z])\b/g, (_, a, b) => "§" + (a + b).toLowerCase()).replace(/\bUS\$/g, "$");
  if (s.includes("Ctrl")) s = s.replace(/\bDel\b/g, "delete").replace(/\bCtrl\b/g, "control");
  s = s.replace(/(\d)'(\d{1,2})"/g, "$1 foot $2").replace(/(§[ap]m\s+)(ET|PT|CT|MT)\b/g, (_, a, b) => a + "§" + b.toLowerCase());
  s = s.replace(/(?<![\d.])(\d{1,2})\.([0-5]\d)(?=\s?§[ap]m)/g, "$1:$2").replace(/(^|[\s(])[-−](?=[$€£])/g, "$1minus ").replace(/([$€£])(\d+)\s?[-–]\s?[$€£]?(?=\d)/g, "$2 to $1");
  // Versions: "6.5.0-14"
  s = s.replace(/(?<![\d.,])(\d+(?:\.\d+){2,})(-\d+)?(?![.,-]?\d)/g, (x, v, r) =>
    /^(?:\d{1,2}\.\d{1,2}\.(?:19|20)\d\d|\d{3}\.\d{3}\.\d{4})$/.test(x) ? x : " " + v.split(".").map((y) => (y.length > 2 || y[0] === "0" ? enDigits(y) : enInteger(y))).join(" point ") + (r ? " dash " + enNumber(r.slice(1)) : ""));
  s = s.replace(/(?<![\d/])(\d+\.\d)\/(\d{1,2})(?![\d/])/g, "$1 out of $2");
  s = s.replace(/\b(\d+)\s?¢/g, (_, n) => `${n} cent${n === "1" ? "" : "s"}`);

  // Fractions and dates such as "due 31/12"
  s = s.replace(/(\d+)?\s?([½⅓⅔¼¾⅛])/g, (_, n, f) => (n ? `${n} and ${EN_FRACTION[f]}` : " " + EN_FRACTION[f]));
  s = s.replace(/(?<![\d/.,])(\d+) (1\/2|1\/3|2\/3|1\/4|3\/4)(?![\d/])/g, (_, n, f) => `${n} and ${EN_FRACTION[f]}`);
  s = s.replace(/(?<![\d/.,])(\d)\/(\d{1,2})(?= of\b)/g, (x, a, b) => enFraction(x, a, b, true));
  s = s.replace(/(?<![\d/.,])(\d+) ([1-9]\d?)\/([2-9]|16)(?![\d/])/g, (x, n, a, b) => (+a < +b ? `${n} and ${enFraction(`${a}/${b}`, a, b)}` : x));
  s = s.replace(/(\b(?:[Oo]n|[Uu]ntil|[Ff]rom|[Dd]ue|[Aa]rriving|[Dd]ated?:?|[Ss]ince|[Ee]xpires?|[Ee]nds?|[Bb]efore|[Aa]fter|[Dd]elivered|[Ss]hipped:?|[A-Z][a-z]+day,?)\s)?(?<![\d/.,])(\d{1,2})\/(\d{1,2})(?![\d/]|\.\d)/g, (x, cue = "", a, b) => {
    const f = `${a}/${b}`;
    if (EN_FRACTION[f] && !/^on/i.test(cue)) return cue + EN_FRACTION[f];
    if (f === "24/7" || f === "9/11" || f === "50/50") return `${cue}${a} ${b}`;
    if (cue || (b.length === 2 && (+a > 12 || a[0] === "0" || b[0] === "0"))) {
      const [d, m] = +a > 12 ? [a, b] : [b, a];
      if (okDate(d, m)) return `${cue}${MONTHS[m - 1]} ${enOrdinal(d)}`;
    }
    return cue + enFraction(f, a, b);
  });
  s = s.replace(/(?<![\d.])(\d{1,2})\.(\d{1,2})\.((?:19|20)\d\d)(?!\.?\d)/g, (x, d, m, y) => (okDate(d, m) ? `${MONTHS[m - 1]} ${enOrdinal(d)}, ${y}` : x));

  // Times: "14:00-16:00", "9 am - 5 pm", "2h 15"; ratios: "16:9"
  s = s.replace(/(\d:\d\d|§[ap]m)\s*[-–—]\s*(?=\d)/g, "$1 to ");
  s = s.replace(/(?<![\d.,])(\d{1,2})\s?h\s?(\d{1,2})(?:\s?m(?:in)?)?\b/g, (_, h, m) => `${h} hour${h === "1" ? "" : "s"} ${m} minutes`);
  s = s.replace(/(?<![\d:.])(\d+):(\d{1,3}(?:,\d{3})+|\d(?![\d:]))/g, "$1 to $2");

  // Codes: "HP-V2-114", "INV-2026-144"
  const code = (c) => c.match(/[A-Z]+|\d+/g).map((x) => {
    const low = x.toLowerCase();
    if (/\d/.test(x)) return /^(?:19|20)[1-9]\d$/.test(x) ? enYear(x) : x[0] === "0" || (x.length > 2 && !/00$/.test(x)) ? enDigits(x) : enInteger(x);
    return x.length > 2 && (caps.get(x) === "=" || (x.length > 3 && known.has(low))) ? low : "§" + low;
  }).join(" ");
  s = s.replace(/\b([A-Z])(\d+)\s?[-–]\s?\1(\d+)\b/g, "$1$2 to $1$3");
  s = s.replace(/(?<![\w§-])(?=[A-Z\d-]*[A-Z])(?=[A-Z\d-]*\d)[A-Z\d]+(?:-[A-Z\d]+)+(?![\w-])/g, code);
  s = s.replace(/\b(?=[A-Z\d]*\d)(?=[A-Z\d]*[A-Z])[A-Z\d]{8,}\b|(?<=\b[Ff]light )[A-Z\d]{2}\d{2,4}\b/g, code).replace(/\b([2-6])G\b/g, "$1 §g").replace(/\b([AI])(?=\d)/g, (_, a) => `§${a.toLowerCase()} `);

  // Digits to be read one by one: phone numbers, "#4471", "2026-0417"
  const list = (g) => g.map(enDigits).join(", ");
  s = s.replace(/(?<![\d.,])[1-9]\d{0,2}(?: 000)+(?![\d.,]*\d)/g, (x) => x.replace(/ /g, ""));
  s = s.replace(/(?<!\d)\(?(\d{3})\)?[ .-]\s?(\d{3})[.-](\d{4})(?!\d)/g, (_, a, b, c) => list([a, b, c]));
  s = s.replace(/(?<![\w.,$€£:/-])\+?\d+(?: \d+)+(?![.,:/-]?\d|\s?%)/g, (x) => {
    const g = x.replace(/^\+/, "").split(" ");
    if (g.join("").length < 7 || (g.length < 3 && !/^[0+]/.test(x)) || g.every((y) => /^(?:19|20)\d\d$/.test(y))) return x;
    return (x[0] === "+" ? "plus " : "") + list(g);
  });
  s = s.replace(/(#|\b(?:(?:PIN|ID|[Cc]ode|[Pp]asscode|[Rr]eference)(?: is|:)?|[Nn]umber|(?:ends|ending) (?:in|with))\s)(\d{4,})(?![.,-]?\d)/g, (_, a, n) => a + enDigits(n));
  s = s.replace(/\b([Nn]umber|Law) (\d+)-(\d{3,})(?![.,:-]?\d)/g, (_, w, a, b) => `${w} ${list([a, b])}`);
  s = s.replace(/(?<![\d.,$€£:-])(\d+)-(\d+)(?![.,:-]?\d)/g, (x, a, b) => {
    const years = [a, b].every((y) => /^(?:18|19|20)\d\d$/.test(y));
    return (b[0] === "0" && b.length > 1) || (!years && (Math.min(a.length, b.length) > 3 || b.length > 4 || (a.length === 3 && b.length === 4) || (a.length === 4 && b.length < 4))) ? list([a, b]) : x;
  });

  // Sizes and sums
  s = s.replace(/(\d)\s?−\s?(?=\d)|(\d)\s-\s(?=\d[\d.,]*\s?=)/g, (_, a, b) => (a || b) + " minus ");
  if (!s.includes("=")) s = s.replace(/\s?×\s?(?=\d)|(?<=\d)\s?x\s?(?=\d)/g, " by ");

  // "Henry VIII", "World War II"
  s = s.replace(/\b(War|Part|Chapter|Phase|Type|Volume|Act) I(?=\s+(?:and|or|to|is|was)\b|[,.;:!?)]|$)/g, "$1 one");
  return s.replace(/\b(?!(?:The|An|My|His|Her|This|That|And|With|Her)\b)([A-Z][a-z]+) (?=[IVX]{2}|[IVXL]{3})((?:XL|L)?X{0,3}(?:IX|IV|V?I{0,3}))(?![\w'-])/g, (_, a, n) =>
    KINGS.test(a) ? `${a} the ${enOrdinal(String(roman(n)))}` : `${a} ${enInteger(String(roman(n)))}`);
}

/** English text -> words, "§abc" (letter names) and , . ? ! only. */
function normalizeEnglish(text, caps = new Map(), known = new Map()) {
  let s = text.normalize("NFC").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/[’‘`]/g, "'").replace(/[\r\n]+/g, ". ");
  s = expandShort(lowDigits(s).replace(/§/g, " section ").replace(/https?:\/\//gi, "")).replace(FILE, (_, a, x) => a.replace(/[_-]/g, " ").replace(/@/g, " at ").replace(/\//g, " slash ") + " dot " + EN_FILE[x.toLowerCase()]);
  s = s.replace(/\b(?:[\w.+-]+@)?(?:[a-z0-9-]+\.)+(?:com|vn|org|net|io|edu|gov|co|ai|dev|sh|app|uk|info|xyz|ly|tv|eu)\b(?:\/[\w/.-]*)?/gi, (x) => x.replace(/[/.]+$/, "").replace(/^www\./i, "§www.").replace(/@/g, " at ").replace(/\./g, " dot ").replace(/\//g, " slash ").replace(/[_+-]/g, " ") + (/\.$/.test(x) ? "." : ""));
  s = s.replace(/\be\.g\.,?/gi, "for example").replace(/\bi\.e\.,?/gi, "that is").replace(/\betc\b\.?/gi, "et cetera").replace(/(?<=\d)\s?([ap])(\.?)m\b(\.?)/gi, (x, a, b, c, at, all) => ` §${a.toLowerCase()}m${c && (!b || !all.slice(at + x.length).trim()) ? "." : ""} `);
  s = s.replace(/\b([A-Z][a-z]+) St\b(?!\.?\s+[A-Z])\.?/g, "$1 Street").replace(/\b(Mrs?|Ms|Dr|Prof|Capt|Lt|Sgt|St|vs|Jr|Sr)\b\.?/g, (_, a) => EN_TITLE[a]);
  s = s.replace(/\b(Ave(?! Maria)|Blvd|Rd|Ln|[Dd]ept|[Aa]pprox)\b/g, (_, a) => EN_SHORT[a.toLowerCase()]).replace(/(?<=\d(?:st|nd|rd|th) )fl\b/g, "floor");
  s = s.replace(/(?<![A-Za-z.])(?:[A-Z]\.){2,}[A-Z]?(?![A-Za-z])/g, (x) => x.replace(/\./g, "") + (/\.$/.test(x) ? " " : ""));
  s = englishForms(s, caps, known);

  // Dates and times
  s = s.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (x, y, m, d) => (+m >= 1 && +m <= 12 && +d <= 31 ? `${MONTHS[m - 1]} ${enOrdinal(d)}, ${enYear(y)}` : x));
  s = s.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g, (x, a, b, y) => {
    const [m, d] = +a > 12 ? [b, a] : [a, b];
    return +m >= 1 && +m <= 12 && +d >= 1 && +d <= 31 ? `${MONTHS[m - 1]} ${enOrdinal(d)}, ${enYear(y)}` : x;
  });
  s = s.replace(new RegExp(`\\b(${MONTHS.join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:.,]*\\d)`, "g"), (x, m, d) => `${m} ${enOrdinal(d)}`);
  s = s.replace(new RegExp(`\\b(${MONTHS.join("|")})\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(?=\\d{4}\\b)`, "g"), (x, m, d) => `${m} ${enOrdinal(d)}, `);
  s = s.replace(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?!\d)(\s?§[ap]m)?/g, (x, h, m, c, p) =>
    +h < 25 && +m < 60 ? `${enInteger(h)} ${m === "00" ? (p ? "" : "o'clock") : m[0] === "0" ? `oh ${EN_ONES[+m]}` : enInteger(m)}${c ? ` and ${enInteger(c)} seconds` : ""}${p || ""}` : x);

  // Ordinals, decades, money, ranges, fractions
  s = s.replace(/\b(\d+)(?:st|nd|rd|th)\b/gi, (_, n) => enOrdinal(n));
  s = s.replace(/(?<![\d.,])'?(\d{2}|1[1-9]\d0|20\d0)'?s\b/g, (_, n) => (n.length === 4 ? enYear(n) : enInteger(n)).replace(/y$/, "ie") + "s");
  s = s.replace(new RegExp(`([$€£])\\s?(${EN_NUM})(?:\\s?(thousand|million|billion|trillion|k|m|bn|b)\\b)?`, "gi"), (_, c, n, k) => {
    const [one, sub] = { $: ["dollar", "cent"], "€": ["euro", "cent"], "£": ["pound", "penny"] }[c];
    if (k) return `${enNumber(n)} ${{ k: "thousand", m: "million", bn: "billion", b: "billion" }[k.toLowerCase()] || k} ${one}s`;
    const [a, b] = n.replace(/,/g, "").split(".");
    const w = `${enInteger(a)} ${one}${+a === 1 ? "" : "s"}`;
    return b && b.length === 2 && +b ? `${+a ? w + " and " : ""}${enInteger(b)} ${+b === 1 ? sub : sub === "penny" ? "pence" : sub + "s"}` : b && +b ? `${enNumber(n)} ${one}s` : w;
  });
  s = s.replace(/\b1\/2\b/g, " a half ").replace(/\b1\/4\b/g, " a quarter ").replace(/\b3\/4\b/g, " three quarters ");
  s = s.replace(/(?<![\d.])\d+(?:-\d+){2,}(?![.,]?\d)/g, (x) => (/^\d{1,2}(?:-[1-9]?\d)+$/.test(x) ? x.replace(/-/g, " ") : x.split("-").map(enDigits).join(", ")));
  s = s.replace(/(\d)\s?[-–—]\s?(?=\d)/g, "$1 to ").replace(/(^|[\s(])[-−](?=\d)/g, "$1minus ");

  // Numbers with units, years, the rest
  const unit = Object.keys(EN_UNIT).sort((a, b) => b.length - a.length).join("|");
  s = s.replace(new RegExp(`(?<![\\d.,])(${EN_NUM})\\s?(${unit})(?![\\p{L}\\d])`, "giu"), (_, n, u) => ` ${enNumber(n)} ${n === "1" ? EN_UNIT[u.toLowerCase()] : enPlural(EN_UNIT[u.toLowerCase()])} `);
  s = s.replace(/(?<=\p{L})(?=\d)|(?<=\d)(?=\p{L})/gu, " ");
  s = s.replace(/(?<![\d.,])(1[1-9]\d\d|20\d\d)(?!\d|[.,]\d)/g, (y) => ` ${enYear(y)} `);
  s = s.replace(new RegExp(EN_NUM, "g"), (n) => ` ${enNumber(n)} `);

  // Symbols and punctuation; apostrophes stay inside words
  s = s.replace(/[*_]+/g, " ").replace(/[&+=@~≈><×÷#%/±≥≤²³]/g, (c) => EN_SYMBOL[c]).replace(/\s[-–—]+\s|—/g, ", ").replace(/[-–−]/g, " ");
  s = s.replace(/…|\.{2,}/g, ".").replace(/[;:()[\]{}]/g, ",").replace(/(?<!\p{L})'|'(?!\p{L})/gu, " ").replace(/[^\p{L}\p{M}\s,.?!§']/gu, " ");
  s = s.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " ");

  // Capitals: letter names, unless it is a word or the whole text is in capitals
  const shout = !/\p{Ll}/u.test(text) && /\p{Lu}{2,}\s+\p{Lu}{2,}/u.test(text), small = new RegExp(`^(?:${EN_SMALL})$`);
  s = s.replace(/(?<![\p{L}§'])\p{Lu}{2,}(?![\p{L}'])/gu, (w) => {
    const low = w.toLowerCase();
    if (shout || !/^[A-Z]+$/.test(w)) return low;
    if (w === "US" || w === "IT") return "§" + low;
    return small.test(low) || caps.get(w) === "=" || (w.length > 3 && known.has(low)) ? low : "§" + low;
  });
  s = s.toLowerCase().replace(/(?<![\p{L}§'])[b-hj-z](?![\p{L}'])/gu, "§$&");
  return tidy(s);
}

// Sounds that only occur in English readings ("ây" is əɪ, so a bare ɪ after ə does not count).
const EN_SOUND = /[æɚɑʌʒθðɾɡʊᵻɐd]|(?<!t)ʃ|[iuɔɜ]ː|aɪ|eɪ|ɔɪ|(?<!ə)ɪ/;
const VI_MARK = /[\u0300\u0301\u0302\u0303\u0306\u0309\u031b\u0323đ]/;
const WORD = /§[a-z]+|[\p{L}\p{M}]+(?:'\p{L}+)*|[,.?!]/gu;
const SYLLABLE = /^(ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdđghklmnprstvx])?[aeiouy]{1,3}(ch|nh|ng|[cmnpt])?$/;
const LETTERS = "\0abcdefghijklmnopqrstuvwxyz'";
const plainLetters = (w) => w.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d");

class G2P {
  /** lexicon: the unpacked text of lexicon.txt.gz. ort, letters: ONNX Runtime and a session of letters.onnx, for unlisted words. */
  constructor(lexicon, ort = null, letters = null) {
    const [words, caps, sounds, cost, two] = lexicon.split("\n\n");
    this.words = new Map(words.split("\n").map((l) => { const [w, ...p] = l.split("\t"); return [w, p]; }));
    this.caps = new Map(caps.trim().split("\n").map((l) => l.split("\t")));
    this.sounds = [...(sounds || "").trimEnd()];
    // Cost of each Vietnamese word, "học sinh" as well as "học"; English words with two readings and the weights that choose.
    const rows = (s) => (s ? s.trim().split("\n").map((l) => l.split("\t")) : []);
    this.cost = new Map(rows(cost).map(([w, c]) => [w, +c]));
    this.two = new Map(rows(two).filter((r) => r.length === 4).map(([w, a, b, s]) => [w, [a, b, +s]]));
    this.weight = new Map(rows(two).filter((r) => r.length === 2).map(([k, v]) => [k, +v]));
    Object.assign(this, { ort, letters, learned: new Map() });
  }

  /** Text -> sentences; "Dr. Smith" and "TP. Huế" are not split. */
  sentences(text) {
    text = text.replace(/[^\n]+/g, (x) => (VI_MARK.test(x.normalize("NFD")) ? x : expandShort(x)));
    return text.split(/(?<=[.!?…])(?<!(?<!\p{L})(?:Mrs?|Ms|Dr|Prof|Gen|Capt|Lt|Sgt|St|vs|TP|GS|PGS|TS|Th\.?S|BS|Q|P)\.)\s+|\n+/u).filter((s) => /[\p{L}\d]/u.test(s));
  }

  isEnglish(text) {
    const w = text.normalize("NFC").replace(/[’‘]/g, "'").replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " ").toLowerCase().match(/[\p{L}\p{M}]+(?:'\p{L}+)*/gu) || [];
    if (w.filter((x) => VI_MARK.test(x.normalize("NFD"))).length > w.length / 10) return false;
    const n = w.filter((x) => { const e = this.words.get(x); return x.includes("'") || (e ? !!e[1] || EN_SOUND.test(e[0]) : x.length > 2); }).length;
    if (w.length === 1 && /\d/.test(text) && (EN_ALONE.test(w[0]) || (n && /^[a-z]{3,}ed$/.test(w[0])))) return true;
    if (w.length < 3 && n === 1 && /\d/.test(text) && /^it('s)?$/.test(w[0])) return true;
    return n > 1 && n >= 0.6 * w.length;
  }

  /** For each sentence [is it English, does it take the English style]. One word such as "Hello!" or "Total: 42" goes with the English next to it. */
  languages(sentences) {
    const en = sentences.map((x) => this.isEnglish(x)), out = [];
    sentences.forEach((x, i) => {
      const w = x.match(/[\p{L}\p{M}]+(?:['’]\p{L}+)*/gu) || [];
      const near = !en[i] && w.length < 2 && !VI_MARK.test(x.normalize("NFD")) && (en.slice(Math.max(i - 1, 0), i + 2).some(Boolean) || (i > 0 && out[i - 1][1]));
      const e = near && w.length ? this.words.get(w[0].toLowerCase()) : null;
      out.push([en[i] || (near && (!e || !!e[1] || EN_SOUND.test(e[0]))), en[i] || near]);
    });
    return out;
  }

  normalize(text) {
    const s = this.sentences(text), l = this.languages(s);
    return s.map((x, i) => (l[i][0] ? normalizeEnglish : normalize)(x, this.caps, this.words)).join(" ");
  }

  /** [phonemes, does it take the English style] of every sentence. */
  styled(text) {
    const s = this.sentences(text);
    return this.languages(s).map(([en, style], i) => [this.phonemize(s[i], en), style]).filter(([p]) => /[^\s,.?!]/.test(p));
  }

  /** Dictionary entry [sounds, sounds between English words], possessives and learned words included. */
  entry(w) {
    const e = this.words.get(w) || this.learned.get(w);
    if (e || !/'s$/.test(w)) return e;
    const b = this.entry(w.slice(0, -2)), p = b && (b[1] || b[0]);
    return p && [p + (/(?:[szʃʒ])$/.test(p) ? "ᵻz" : /[ptkfθ]$/.test(p) ? "s" : "z")];
  }

  /** Ask the letters model about words that are in no list. Without a model they are pieced together by guess(). */
  async learn(text) {
    if (!this.letters) return;
    const all = this.sentences(text), l = this.languages(all);
    for (const [i, s] of all.entries()) {
      const en = l[i][0];
      for (const w of (en ? normalizeEnglish : normalize)(s, this.caps, this.words).match(WORD) || []) {
        const x = plainLetters(w).replace(/'s$/, ""), key = w.replace(/'s$/, "");
        if (this.entry(w) || !/^[a-z'’]{2,30}$/.test(x) || (!en && !/^[a-z]{4,}$/.test(key))) continue;
        const ids = BigInt64Array.from([...x], (c) => BigInt(LETTERS.indexOf(c)));
        const { data, dims } = (await this.letters.run({ letters: new this.ort.Tensor("int64", ids, [1, ids.length]) })).sounds;
        let out = "", last = 0;
        for (let t = 0, k = dims[2]; t < dims[1]; t++) {
          let best = 0;
          for (let c = 1; c < k; c++) if (data[t * k + c] > data[t * k + best]) best = c;
          if (best && best !== last) out += this.sounds[best - 1];
          last = best;
        }
        if (out) this.learned.set(key, [out]);
      }
    }
  }

  /** A word that is not in the lexicon: the fewest known pieces, longest first; single letters by name. */
  guess(w) {
    const n = w.length, best = Array(n + 1).fill(null);
    best[n] = [0, []];
    for (let i = n - 1; i >= 0; i--)
      for (let j = n; j > i; j--) {
        const part = w.slice(i, j), e = j - i > 1 && this.words.get(part);
        if (!best[j] || (j - i > 1 && !e)) continue;
        const cost = best[j][0] + (e ? 1 + 1 / (j - i) : 2.2);
        if (!best[i] || cost < best[i][0]) {
          const p = e ? e[1] || e[0] : (LETTER[part] || "").split(" ").map((x) => (this.words.get(x) || [""])[0]).join(" ");
          best[i] = [cost, [p, ...best[j][1]]];
        }
      }
    return best[0][1].filter(Boolean).join(" ");
  }

  /** "I read it yesterday": the sounds of a word with two readings, chosen by its neighbours. */
  reading(tok, i) {
    const w = tok[i], f = [], at = (k) => this.weight.get(k) || 0;
    let [first, second, score] = this.two.get(w);
    for (const [name, j] of [["a", i - 1], ["b", i - 2], ["c", i - 3], ["x", i + 1], ["y", i + 2], ["z", i + 3]]) {
      const v = j >= 0 && j < tok.length ? tok[j].replace(/^§/, "") : "^";
      f.push(name + v);
      if (v.length > 4 && "abxy".includes(name)) f.push(`${name}~${v.slice(-2)}`);
    }
    for (const k of f) score += at(`${w}:${k}`) + (w === "read" || w === "content" ? 0 : at(k));
    for (const v of new Set(tok)) score += at(`${w}:*${v}`);
    return score > 0 ? second : first;
  }

  /** For each token: does it continue the Vietnamese word before it ("học" -> "sinh")? Cheapest split into known words. */
  joined(tok) {
    const out = tok.map(() => false);
    for (let i = 0, j; i < tok.length; i = j + 1) {
      for (j = i; j < tok.length && !/^[,.?!]$/.test(tok[j]); ) j++;
      const best = [[0, 0]];
      for (let e = 1; e <= j - i; e++)
        for (let k = 1; k <= Math.min(4, e); k++) {
          const c = this.cost.get(tok.slice(i + e - k, i + e).join(" ")) ?? (k === 1 ? 40 : null);
          if (c !== null && (!best[e] || best[e - k][0] + c < best[e][0])) best[e] = [best[e - k][0] + c, k];
        }
      for (let e = j - i; e > 0; e -= best[e][1]) for (let k = 1; k < best[e][1]; k++) out[i + e - k] = true;
    }
    return out;
  }

  /** One sentence -> phonemes. */
  phonemize(text, english = this.isEnglish(text)) {
    const tok = (english ? normalizeEnglish : normalize)(text, this.caps, this.words).match(WORD) || [];
    const entry = tok.map((w) => this.entry(w)), join = english ? tok.map(() => false) : this.joined(tok);
    const compound = join.map((a, i) => a || !!join[i + 1]); // "máy in": not the English "in"
    // Words spelled alike in both languages ("a", "do", "can") are read as English next to an English word.
    const en = tok.map((w, i) => english || w[0] === "§" || w.includes("'") || (entry[i] ? EN_SOUND.test(entry[i][0]) || (/^[a-z]+$/.test(w) && !SYLLABLE.test(w)) : /^[a-z]{4,}$/.test(w)));
    for (const [from, step] of [[0, 1], [tok.length - 1, -1]])
      for (let i = from; i >= 0 && i < tok.length; i += step) if (!en[i] && !compound[i] && entry[i] && entry[i][1] && en[i - step]) en[i] = true;
    let out = "";
    tok.forEach((w, i) => {
      if (/^[,.?!]$/.test(w)) return void (out += w);
      const e = entry[i];
      const p = w[0] === "§" ? [...w.slice(1)].map((c) => EN_LETTER[c]).join(" ") : en[i] && this.two.has(w) ? this.reading(tok, i) : e ? (en[i] && e[1]) || e[0] : this.guess(plainLetters(w) === w || !english ? w : plainLetters(w));
      if (p) out += (out ? " " : "") + p;
    });
    return out;
  }
}

async function loadG2P(url, ort = null, lettersUrl = null, providers = ["wasm"]) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`lexicon: HTTP ${r.status}`);
  const b = new Uint8Array(await r.arrayBuffer());
  // Some hosts already unpack .gz files on the way
  const text = b[0] === 0x1f && b[1] === 0x8b ? await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream("gzip"))).text() : new TextDecoder().decode(b);
  const m = ort && lettersUrl && (await fetch(lettersUrl));
  return new G2P(text, ort, m && m.ok ? await ort.InferenceSession.create(new Uint8Array(await m.arrayBuffer()), { executionProviders: providers }) : null);
}

// VietTiny-TTS in the browser: ONNX Runtime Web runs the same streaming loop as chotu_tts.inference.onnx.


const SAMPLE_RATE = 24000;
const LOOKAHEAD = 160, PAUSE = 0.2; // the encoder sees the rest of the sentence; seconds between two passages
const PASSAGE = 330; // phonemes read in one go, as in the training passages
const VERSION = "?v=0.6"; // so that a cached older model is never mixed with this code

async function bytes(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

class VietTiny {
  /**
   * ort: the onnxruntime-web module. base: folder with the model files. providers: ["wasm"], ["webgpu"], in Node ["cpu"].
   * first, grow: phonemes in the first piece of audio, and how many more in each next one. Large pieces suit a GPU.
   */
  static async load(ort, { base = "./", model = "viettiny_int8.onnx", g2p = null, providers = ["wasm"], first = 2, grow = 8 } = {}) {
    const t = new VietTiny();
    const [m, r, vocab, g] = await Promise.all([bytes(base + model + VERSION), bytes(base + "viettiny_rhythm.onnx" + VERSION), fetch(base + "vocab.json" + VERSION).then((r) => r.json()), g2p || loadG2P(base + "lexicon.txt.gz", ort, base + "letters.onnx", providers.includes("cpu") ? ["cpu"] : ["wasm"])]);
    const open = (x) => ort.InferenceSession.create(x, { executionProviders: providers });
    Object.assign(t, { first, grow, ort, base, vocab, g2p: g, voices: new Map(), styles: new Map(), session: await open(m), rhythm: await open(r) });
    // Recurrent state: every input beyond the five below, starting at zero.
    t.states = t.session.inputNames.filter((n) => !["phoneme_chunk", "voice_vec", "commit_len", "hint", "log_dur"].includes(n));
    t.meta = Object.fromEntries((t.session.inputMetadata || []).map((x) => [x.name, x]));
    return t;
  }

  async voice(slug) {
    if (!this.voices.has(slug)) {
      const b = await bytes(`${this.base}voices/${slug}.bin${VERSION}`);
      this.voices.set(slug, new this.ort.Tensor("float32", new Float32Array(b.buffer), [1, b.byteLength / 4]));
    }
    return this.voices.get(slug);
  }

  /** The voice as it reads all-English sentences: its own timbre, another rhythm (first part of the vector). */
  async english(slug) {
    if (!this.styles.has(slug)) {
      const v = Float32Array.from((await this.voice(slug)).data), b = await bytes(`${this.base}voices/en/${slug}.bin${VERSION}`);
      v.set(new Float32Array(b.buffer));
      this.styles.set(slug, new this.ort.Tensor("float32", v, [1, v.length]));
    }
    return this.styles.get(slug);
  }

  zeros() {
    const T = this.ort.Tensor;
    return Object.fromEntries(this.states.map((n) => {
      const { type, shape } = this.meta[n], dims = shape.map((d) => (typeof d === "number" ? d : 1)), k = dims.reduce((a, b) => a * b, 1);
      return [n, type === "int64" ? new T("int64", new BigInt64Array(k), dims) : new T("float32", new Float32Array(k), dims)];
    }));
  }

  /** One passage of phoneme ids -> audio chunks. */
  async *ids(ids, vec) {
    const T = this.ort.Tensor;
    const int = (x) => new T("int64", BigInt64Array.from(x, BigInt), [1, x.length]);
    const { hint, log_dur } = await this.rhythm.run({ phonemes: int(ids), voice_vec: vec }), d = hint.dims[2]; // reads the whole text once
    let state = this.zeros(), n = this.first;
    for (let pos = 0; pos < ids.length; n += this.grow) {
      const c = Math.min(n, ids.length - pos), w = ids.slice(pos, pos + c + LOOKAHEAD);
      const text = { hint: new T("float32", hint.data.slice(pos * d, (pos + w.length) * d), [1, w.length, d]), log_dur: new T("float32", log_dur.data.slice(pos, pos + w.length), [1, w.length]) };
      const out = await this.session.run({ ...state, ...text, voice_vec: vec, phoneme_chunk: int(w), commit_len: new T("int64", BigInt64Array.of(BigInt(c)), [1]) });
      state = Object.fromEntries(this.states.map((k) => [k, out[`new_${k}`] || state[k]]));
      pos += c;
      yield out[this.session.outputNames[0]].data;
    }
  }

  /** Text -> [phonemes, is it an English sentence] of every sentence. */
  async phonemes(text) {
    await this.g2p.learn(text);
    return this.g2p.styled(text);
  }

  /** Join neighbouring sentences, so that the voice reads on from one to the next. English ones stay apart: they have a rhythm of their own. */
  static passages(sentences) {
    const out = [], len = (s) => [...s].length;
    for (const [s, english] of sentences) {
      const last = out.at(-1);
      if (last && last[1] === english && len(last[0]) + 1 + len(s) <= PASSAGE) last[0] += " " + s;
      else out.push([s, english]);
    }
    return out;
  }

  /** Text -> pieces of audio (Float32Array), each as soon as it is ready. */
  async *stream(text, slug = "hai_dang") {
    for (const [i, [p, english]] of VietTiny.passages(await this.phonemes(text)).entries()) {
      if (i) yield new Float32Array(SAMPLE_RATE * PAUSE);
      yield* this.ids([0, ...[...p].map((c) => this.vocab[c]).filter((x) => x !== undefined), 0], await (english ? this.english(slug) : this.voice(slug)));
    }
  }

  /** Text -> Float32Array at 24 kHz. */
  async synthesize(text, slug = "hai_dang", onProgress = () => {}) {
    const sentences = VietTiny.passages(await this.phonemes(text)), parts = [];
    for (const [i, [p, english]] of sentences.entries()) {
      const vec = await (english ? this.english(slug) : this.voice(slug));
      if (i) parts.push(new Float32Array(SAMPLE_RATE * PAUSE));
      const ids = [0, ...[...p].map((c) => this.vocab[c]).filter((x) => x !== undefined), 0];
      for await (const a of this.ids(ids, vec)) parts.push(a);
      onProgress(i + 1, sentences.length);
      await new Promise((r) => setTimeout(r)); // let the page repaint
    }
    const out = new Float32Array(parts.reduce((s, a) => s + a.length, 0));
    let at = 0;
    for (const a of parts) out.set(a, at), (at += a.length);
    return out;
  }
}

/** Float32Array -> 16-bit mono WAV. */
function wav(audio) {
  const b = new DataView(new ArrayBuffer(44 + audio.length * 2)), str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"), b.setUint32(4, 36 + audio.length * 2, true), str(8, "WAVEfmt "), b.setUint32(16, 16, true), b.setUint16(20, 1, true), b.setUint16(22, 1, true);
  b.setUint32(24, SAMPLE_RATE, true), b.setUint32(28, SAMPLE_RATE * 2, true), b.setUint16(32, 2, true), b.setUint16(34, 16, true), str(36, "data"), b.setUint32(40, audio.length * 2, true);
  for (let i = 0; i < audio.length; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, audio[i])) * 32767, true);
  return new Blob([b.buffer], { type: "audio/wav" });
}

return { VietTiny: VietTiny, SAMPLE_RATE: SAMPLE_RATE };
};

(function () {
    'use strict';

    if (window.top !== window.self) return;
    if (document.getElementById('wblock-viettiny-reader')) return;

    var HOST_ID = 'wblock-viettiny-reader';
    var STORAGE_VOICE = 'wblock.viettinyReader.voice';
    var ASSET_CDN = 'https://cdn.jsdelivr.net/gh/quzanh1130/VietTiny-TTS@main/';
    var ORT_WASM_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm';
    var VIRTUAL_BASE = 'viettiny:///';
    var MODEL_VERSION = '?v=0.6';
    var SAMPLE_RATE = 24000;

    var VOICES = [
        ['ngoc_huyen', 'Ngọc Huyền · Nữ · Bắc'],
        ['truc_ly', 'Trúc Ly · Nữ · Bắc'],
        ['mai_anh', 'Mai Anh · Nữ · Bắc'],
        ['doan_trang', 'Đoan Trang · Nữ · Bắc'],
        ['quynh_anh', 'Quỳnh Anh · Nữ · Bắc'],
        ['ngoc_linh', 'Ngọc Linh · Nữ · Bắc'],
        ['hai_dang', 'Hải Đăng · Nam · Bắc'],
        ['minh_duc', 'Minh Đức · Nam · Bắc'],
        ['thien_minh', 'Thiện Minh · Nam · Bắc'],
        ['adam_bua', 'Adam bựa · Nam · Bắc'],
        ['thien_tam_duc', 'Thiền Tâm Đức · Nam · Bắc'],
        ['pham_tuyen', 'Phạm Tuyên · Nam · Bắc'],
        ['xuan_vinh', 'Xuân Vĩnh · Nam · Bắc'],
        ['thanh_binh', 'Thanh Bình · Nam · Bắc'],
        ['quoc_tuan', 'Quốc Tuấn · Nam · Bắc'],
        ['quang_son', 'Quang Sơn · Nam · Trung'],
        ['ngoc_tran', 'Ngọc Trân · Nữ · Trung'],
        ['thai_son', 'Thái Sơn · Nam · Nam'],
        ['minh_triet', 'Minh Triết · Nam · Nam'],
        ['duc_tri', 'Đức Trí · Nam · Nam'],
        ['thuc_doan', 'Thục Đoan · Nữ · Nam'],
        ['thuy_dung', 'Thùy Dung · Nữ · Nam'],
        ['my_duyen', 'Mỹ Duyên · Nữ · Nam'],
        ['kim_thanh', 'Kim Thanh · Nữ · Nam']
    ];

    function readStored(key, fallback) {
        try {
            if (typeof GM_getValue === 'function') {
                var shared = GM_getValue(key, null);
                if (shared !== null && typeof shared !== 'undefined') return shared;
            }
        } catch (e) { /* Storage is optional. */ }
        try {
            var local = localStorage.getItem(key);
            if (local !== null) return JSON.parse(local);
        } catch (e) { /* Storage is optional. */ }
        return fallback;
    }

    function writeStored(key, value) {
        try { if (typeof GM_setValue === 'function') GM_setValue(key, value); } catch (e) { /* ignore */ }
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* ignore */ }
    }

    function resolveAssetUrl(rawUrl) {
        var url = String(rawUrl);
        if (url.indexOf(VIRTUAL_BASE) !== 0) return url;
        var rest = url.slice(VIRTUAL_BASE.length);
        var query = '';
        var q = rest.indexOf('?');
        if (q >= 0) {
            query = rest.slice(q);
            rest = rest.slice(0, q);
        }
        var rel;
        if (rest === 'viettiny_int8.onnx' || rest === 'viettiny_rhythm.onnx' ||
            rest === 'vocab.json' || rest.indexOf('voices/') === 0) {
            rel = 'models/viettiny/' + rest;
        } else {
            rel = 'web/' + rest;
        }
        return ASSET_CDN + rel + query;
    }

    function requestBytes(url) {
        return new Promise(function (resolve, reject) {
            if (typeof GM_xmlhttpRequest === 'function') {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url,
                    responseType: 'arraybuffer',
                    onload: function (response) {
                        var status = Number(response && response.status) || 0;
                        var body = response && response.response;
                        if ((status >= 200 && status < 300) || (status === 0 && body)) {
                            resolve(body);
                        } else {
                            reject(new Error('HTTP ' + status + ': ' + url));
                        }
                    },
                    onerror: function () { reject(new Error('Không tải được: ' + url)); },
                    ontimeout: function () { reject(new Error('Hết thời gian tải: ' + url)); }
                });
                return;
            }
            fetch(url).then(function (response) {
                if (!response.ok) throw new Error('HTTP ' + response.status + ': ' + url);
                return response.arrayBuffer();
            }).then(resolve, reject);
        });
    }

    function toArrayBuffer(body) {
        if (body instanceof ArrayBuffer) return body;
        if (body && body.buffer instanceof ArrayBuffer) {
            return body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength);
        }
        throw new Error('Dữ liệu tải về không phải nhị phân.');
    }

    var assetCache = {};
    function fetchAsset(rawUrl) {
        var url = resolveAssetUrl(rawUrl);
        if (!assetCache[url]) {
            assetCache[url] = requestBytes(url).then(toArrayBuffer).catch(function (error) {
                delete assetCache[url];
                throw error;
            });
        }
        return assetCache[url].then(function (buffer) {
            return new Response(buffer, { status: 200 });
        });
    }

    var wasmBytesPromise = null;
    function loadWasmBytes() {
        if (!wasmBytesPromise) {
            wasmBytesPromise = requestBytes(ORT_WASM_URL).then(toArrayBuffer).catch(function (error) {
                wasmBytesPromise = null;
                throw error;
            });
        }
        return wasmBytesPromise;
    }

    function prefetchModelAssets() {
        [
            VIRTUAL_BASE + 'viettiny_int8.onnx' + MODEL_VERSION,
            VIRTUAL_BASE + 'viettiny_rhythm.onnx' + MODEL_VERSION,
            VIRTUAL_BASE + 'vocab.json' + MODEL_VERSION,
            VIRTUAL_BASE + 'lexicon.txt.gz' + MODEL_VERSION,
            VIRTUAL_BASE + 'letters.onnx' + MODEL_VERSION
        ].forEach(function (url) {
            fetchAsset(url).catch(function () { /* Reported by the real load. */ });
        });
    }

    var enginePromise = null;
    function loadEngine(onProgress) {
        if (enginePromise) return enginePromise;
        enginePromise = (async function () {
            if (onProgress) onProgress('Đang tải VietTiny (~13 MB, lần đầu)…');
            prefetchModelAssets();
            var ort = createOrt();
            ort.env.wasm.numThreads = 1;
            ort.env.logLevel = 'error';
            ort.env.wasm.wasmBinary = new Uint8Array(await loadWasmBytes());
            if (onProgress) onProgress('Đang khởi động giọng đọc…');
            var viettiny = createVietTiny(fetchAsset);
            var tts = await viettiny.VietTiny.load(ort, { base: VIRTUAL_BASE });
            return { tts: tts, sampleRate: viettiny.SAMPLE_RATE || SAMPLE_RATE };
        })().catch(function (error) {
            enginePromise = null;
            wasmBytesPromise = null;
            throw error;
        });
        return enginePromise;
    }

    function cleanText(value) {
        return String(value || '')
            .replace(/\u00a0/g, ' ')
            .replace(/\r/g, '\n')
            .replace(/[ \t\f\v]+/g, ' ')
            .replace(/ *\n */g, '\n')
            .replace(/\n{2,}/g, '\n')
            .replace(/^\s+|\s+$/g, '');
    }

    function cleanTitle(value) {
        return cleanText(value).replace(/\s+/g, ' ').trim();
    }

    function extractArticle() {
        var clone = document.cloneNode(true);
        var clonedHost = clone.getElementById ? clone.getElementById(HOST_ID) : null;
        if (clonedHost) clonedHost.remove();

        var article = null;
        try {
            article = new Readability(clone, { charThreshold: 120 }).parse();
        } catch (e) { /* Fall back to simple extraction. */ }

        var title = cleanTitle((article && article.title) || document.title || '');
        var text = cleanText(article && article.textContent ? article.textContent : '');

        if (text.length < 120) {
            var candidates = document.querySelectorAll(
                'article, main, [role="main"], .article-body, .article-content, .content-detail, ' +
                '.detail-content, .entry-content, .post-content, .fck_detail, #contentdetail, #article-body'
            );
            var best = '';
            for (var i = 0; i < candidates.length; i++) {
                var candidate = cleanText(candidates[i].innerText || candidates[i].textContent || '');
                if (candidate.length > best.length) best = candidate;
            }
            if (best.length < 120 && document.body) {
                best = cleanText(document.body.innerText || document.body.textContent || '');
            }
            if (best.length > text.length) text = best;
        }

        var heading = document.querySelector('h1');
        if (!title && heading) title = cleanTitle(heading.innerText || heading.textContent || '');

        return { title: title, text: text };
    }

    function splitLongSentence(sentence, maxLength) {
        var parts = [];
        var rest = sentence.trim();
        while (rest.length > maxLength) {
            var cut = rest.lastIndexOf(', ', maxLength);
            if (cut < maxLength * 0.45) cut = rest.lastIndexOf(' ', maxLength);
            if (cut < maxLength * 0.45) cut = maxLength;
            parts.push(rest.slice(0, cut).trim());
            rest = rest.slice(cut).replace(/^[, ]+/, '').trim();
        }
        if (rest) parts.push(rest);
        return parts;
    }

    function splitForSpeech(text) {
        var chunks = [];
        var paragraphs = cleanText(text).split(/\n+/);
        for (var p = 0; p < paragraphs.length; p++) {
            var paragraph = paragraphs[p].trim();
            if (!paragraph) continue;
            var sentences = paragraph.replace(/([.!?…]+)\s+/g, '$1\n').split('\n');
            var current = '';
            for (var i = 0; i < sentences.length; i++) {
                var pieces = sentences[i].trim().length > 360 ?
                    splitLongSentence(sentences[i], 360) : [sentences[i].trim()];
                for (var j = 0; j < pieces.length; j++) {
                    var piece = pieces[j];
                    if (!piece || !/\p{L}|\p{N}/u.test(piece)) continue;
                    if (current && current.length + piece.length + 1 > 380) {
                        chunks.push(current);
                        current = '';
                    }
                    current = current ? current + ' ' + piece : piece;
                }
            }
            if (current) chunks.push(current);
        }
        return chunks;
    }

    function buildUi() {
        var host = document.createElement('div');
        host.id = HOST_ID;
        var shadow;
        try {
            shadow = host.attachShadow({ mode: 'open' });
        } catch (e) {
            host.id = HOST_ID;
            shadow = host;
        }
        var voiceOptions = VOICES.map(function (voice) {
            return '<option value="' + voice[0] + '">' + voice[1] + '</option>';
        }).join('');
        shadow.innerHTML =
            '<style>' +
            ':host{all:initial}' +
            '#root{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
            '#fab{position:fixed;right:16px;bottom:calc(18px + env(safe-area-inset-bottom));z-index:2147483647;' +
            'border:0;border-radius:999px;padding:11px 15px;background:#d9480f;color:#fff;font:600 14px/1.1 inherit;' +
            'box-shadow:0 6px 20px rgba(0,0,0,.28);cursor:pointer;-webkit-tap-highlight-color:transparent}' +
            '#fab:active{transform:scale(.97)}' +
            '#panel{position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));' +
            'margin:0 auto;max-width:460px;z-index:2147483647;box-sizing:border-box;padding:13px;' +
            'border-radius:16px;background:#141821;color:#f3f5f8;box-shadow:0 12px 36px rgba(0,0,0,.42);' +
            'font:14px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
            '#panel[hidden],#fab[hidden]{display:none!important}' +
            '.head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px}' +
            '.brand{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:#ffb08f}' +
            '#close{border:0;background:transparent;color:#aeb6c4;font-size:22px;line-height:1;padding:0 4px;cursor:pointer}' +
            '#title{font-size:15px;font-weight:650;margin-bottom:5px;display:-webkit-box;-webkit-line-clamp:2;' +
            '-webkit-box-orient:vertical;overflow:hidden}' +
            '#status{font-size:13px;color:#b8c0ce;min-height:36px;white-space:pre-wrap;overflow-wrap:anywhere}' +
            '.row{display:flex;align-items:center;gap:8px;margin-top:10px}' +
            '.row button{border:0;border-radius:10px;padding:10px 12px;font:600 14px/1 inherit;cursor:pointer;' +
            '-webkit-tap-highlight-color:transparent}' +
            '#toggle{flex:1;background:#d9480f;color:#fff}' +
            '#toggle:disabled{opacity:.55;cursor:default}' +
            '#stop{background:#2a3140;color:#f3f5f8}' +
            '#stop:disabled{opacity:.4}' +
            '#voice{flex:1;min-width:0;border:1px solid #343d4f;border-radius:10px;padding:9px 8px;' +
            'background:#1c2230;color:#f3f5f8;font:13px/1.2 inherit}' +
            '</style>' +
            '<div id="root">' +
            '<button id="fab" type="button" aria-label="Đọc báo bằng VietTiny">🔊 Đọc báo</button>' +
            '<div id="panel" hidden>' +
            '<div class="head"><span class="brand">VietTiny Reader</span>' +
            '<button id="close" type="button" aria-label="Đóng">×</button></div>' +
            '<div id="title"></div>' +
            '<div id="status" role="status" aria-live="polite"></div>' +
            '<div class="row">' +
            '<button id="toggle" type="button">▶ Đọc</button>' +
            '<button id="stop" type="button" disabled>■ Dừng</button>' +
            '</div>' +
            '<div class="row"><select id="voice" aria-label="Giọng đọc">' + voiceOptions + '</select></div>' +
            '</div></div>';

        var refs = {
            host: host,
            fab: shadow.getElementById('fab'),
            panel: shadow.getElementById('panel'),
            close: shadow.getElementById('close'),
            title: shadow.getElementById('title'),
            status: shadow.getElementById('status'),
            toggle: shadow.getElementById('toggle'),
            stop: shadow.getElementById('stop'),
            voice: shadow.getElementById('voice')
        };
        (document.body || document.documentElement).appendChild(host);
        return refs;
    }

    var ui = buildUi();
    var state = 'idle';
    var runId = 0;
    var audioContext = null;
    var currentArticle = null;

    var savedVoice = String(readStored(STORAGE_VOICE, 'ngoc_huyen') || 'ngoc_huyen');
    var knownVoice = VOICES.some(function (voice) { return voice[0] === savedVoice; });
    ui.voice.value = knownVoice ? savedVoice : 'ngoc_huyen';

    function currentVoice() {
        return ui.voice.value || 'ngoc_huyen';
    }

    function setStatus(text) {
        ui.status.textContent = text || '';
    }

    function setToggle(label, disabled) {
        ui.toggle.textContent = label;
        ui.toggle.disabled = !!disabled;
    }

    function sleep(ms) {
        return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    function makeAudioContext() {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) throw new Error('Trình duyệt không hỗ trợ Web Audio.');
        try {
            return new Ctx({ sampleRate: SAMPLE_RATE });
        } catch (e) {
            return new Ctx();
        }
    }

    function unlockAudio(context) {
        try {
            if (context.state === 'suspended') context.resume();
            var silent = context.createBuffer(1, 1, SAMPLE_RATE);
            var source = context.createBufferSource();
            source.buffer = silent;
            source.connect(context.destination);
            source.start(0);
        } catch (e) { /* Web Audio is best-effort until playback. */ }
    }

    function closeAudio() {
        if (!audioContext) return;
        try { audioContext.close(); } catch (e) { /* ignore */ }
        audioContext = null;
    }

    function scheduleChunk(context, audio, earliest) {
        var buffer = context.createBuffer(1, audio.length, SAMPLE_RATE);
        if (buffer.copyToChannel) buffer.copyToChannel(audio, 0);
        else buffer.getChannelData(0).set(audio);
        var source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        var startAt = Math.max(earliest, context.currentTime + 0.04);
        source.start(startAt);
        return startAt + buffer.duration;
    }

    async function waitWhilePaused(id) {
        while (id === runId && state === 'paused') await sleep(100);
    }

    async function playChunks(engine, chunks, id) {
        var context = audioContext;
        state = 'playing';
        setToggle('⏸ Tạm dừng', false);
        ui.stop.disabled = false;
        var scheduleAt = 0;

        for (var i = 0; i < chunks.length; i++) {
            if (id !== runId) return;
            await waitWhilePaused(id);
            if (id !== runId) return;
            setStatus('Đang đọc ' + (i + 1) + '/' + chunks.length + ' đoạn…');

            var stream = engine.tts.stream(chunks[i], currentVoice());
            for await (var audio of stream) {
                if (id !== runId) return;
                await waitWhilePaused(id);
                if (id !== runId) return;
                if (!audio || !audio.length) continue;
                scheduleAt = scheduleChunk(context, audio, scheduleAt);
                while (id === runId && scheduleAt - context.currentTime > 3.2) {
                    await sleep(120);
                    await waitWhilePaused(id);
                }
            }
        }

        while (id === runId && context.currentTime < scheduleAt - 0.04) {
            await sleep(150);
        }
        if (id !== runId) return;
        state = 'finished';
        setStatus('Đã đọc xong bài viết.');
        setToggle('▶ Đọc lại', false);
        ui.stop.disabled = true;
    }

    function failPlayback(id, error) {
        if (id !== runId) return;
        state = 'error';
        setStatus('Lỗi: ' + (error && error.message ? error.message : String(error)));
        setToggle('▶ Thử lại', false);
        ui.stop.disabled = true;
    }

    function stopPlayback() {
        runId++;
        closeAudio();
        state = 'idle';
        setToggle('▶ Đọc', false);
        ui.stop.disabled = true;
    }

    function startReading() {
        var id = ++runId;
        closeAudio();
        state = 'loading';
        setToggle('⏳ Đang tải…', true);
        ui.stop.disabled = false;

        try {
            audioContext = makeAudioContext();
            unlockAudio(audioContext);
        } catch (e) {
            failPlayback(id, e);
            return;
        }

        var article;
        try {
            article = extractArticle();
        } catch (e) {
            failPlayback(id, e);
            return;
        }
        currentArticle = article;
        ui.title.textContent = article.title || 'Bài viết';

        var speechText = article.text;
        if (article.title && speechText.indexOf(article.title) !== 0) {
            speechText = article.title + '\n' + speechText;
        }
        var chunks = splitForSpeech(speechText);
        if (!chunks.length) {
            failPlayback(id, new Error('Không tìm thấy nội dung bài viết để đọc.'));
            return;
        }

        setStatus('Đã tìm thấy ' + chunks.length + ' đoạn. ' + (article.title ? article.title : ''));
        loadEngine(function (message) {
            if (id === runId) setStatus(message);
        }).then(function (engine) {
            if (id !== runId) return;
            return playChunks(engine, chunks, id);
        }).catch(function (error) {
            failPlayback(id, error);
        });
    }

    function togglePlayback() {
        if (state === 'playing') {
            state = 'paused';
            try { audioContext.suspend(); } catch (e) { /* ignore */ }
            setToggle('▶ Tiếp tục', false);
            setStatus('Đã tạm dừng.');
            return;
        }
        if (state === 'paused') {
            state = 'playing';
            try { audioContext.resume(); } catch (e) { /* ignore */ }
            setToggle('⏸ Tạm dừng', false);
            setStatus('Đang đọc tiếp…');
            return;
        }
        if (state === 'loading') return;
        startReading();
    }

    ui.fab.addEventListener('click', function () {
        ui.fab.hidden = true;
        ui.panel.hidden = false;
        startReading();
    });

    ui.toggle.addEventListener('click', togglePlayback);

    ui.stop.addEventListener('click', function () {
        stopPlayback();
        setStatus('Đã dừng.');
        if (currentArticle) ui.title.textContent = currentArticle.title || 'Bài viết';
    });

    ui.close.addEventListener('click', function () {
        stopPlayback();
        ui.panel.hidden = true;
        ui.fab.hidden = false;
        setStatus('');
    });

    ui.voice.addEventListener('change', function () {
        writeStored(STORAGE_VOICE, currentVoice());
    });

    if (window.__wblockVietTinyReaderDebug) {
        window.__wblockVietTinyReaderDebugObject = {
            extractArticle: extractArticle,
            splitForSpeech: splitForSpeech,
            getState: function () { return state; }
        };
    }
})();
})();
