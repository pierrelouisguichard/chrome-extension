/**
 * ============================================================
 * LINKEDIN PROFILE CONTENT SCRIPT
 * ============================================================
 *
 * Extracts:
 * - Profile name
 * - Profile picture
 * - About / description
 * - ALL Experience entries loaded on the profile
 * - ALL Education entries loaded on the profile
 *
 * Loading strategy:
 * - Detects the actual vertical scroll container
 * - Moves to the top
 * - Scrolls progressively from top to bottom
 * - Waits for LinkedIn lazy-loaded content
 * - Continues while the page/container is still growing
 * - Extracts profile data only after scrolling completes
 *
 * Supported message actions:
 * - getProfileDetails
 * - getProfileDetailsStructured
 * - debugEducation
 *
 * LinkedIn's DOM changes frequently, so this script uses
 * defensive selectors and avoids generated CSS classes where possible.
 */

/* ============================================================
 * CONFIG
 * ============================================================
 */

const CONFIG = {
  scrollStep: 800,

  scrollDelayMs: 400,

  bottomWaitMs: 400,

  initialTopWaitMs: 400,

  finalWaitMs: 400,

  maxScrollRounds: 200,

  stableBottomRounds: 1,

  bottomTolerancePx: 150,
};

/* ============================================================
 * LOGGING
 * ============================================================
 */

const LOG_PREFIX = "[LinkedIn Profile Extractor]";

function log(...args) {
  console.log(LOG_PREFIX, ...args);
}

function logWarn(...args) {
  console.warn(LOG_PREFIX, ...args);
}

function logError(...args) {
  console.error(LOG_PREFIX, ...args);
}

/* ============================================================
 * POPUP PROGRESS
 * ============================================================
 */

/**
 * Sends progress information to popup/background script.
 *
 * Failure is ignored because the popup may not currently be open.
 */
function reportProgress(message) {
  log("PROGRESS:", message);

  try {
    chrome.runtime.sendMessage({
      action: "extractionProgress",
      message,
    });
  } catch (error) {
    // Popup/background receiver may not currently exist.
  }
}

/* ============================================================
 * ASYNC HELPERS
 * ============================================================
 */

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/* ============================================================
 * TEXT HELPERS
 * ============================================================
 */

/**
 * Normalizes extracted text.
 */
function cleanText(text) {
  if (!text) {
    return "";
  }

  return String(text)
    .replace(/\u200B/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns normalized text from an element.
 */
function getElementText(element) {
  if (!element) {
    return "";
  }

  return cleanText(element.textContent || "");
}

/**
 * Removes LinkedIn UI-only text.
 */
function isExcludedText(text) {
  const normalized = cleanText(text).toLowerCase();

  if (!normalized) {
    return true;
  }

  const excluded = new Set([
    "show all",
    "see more",
    "more",
    "see less",
    "show less",
  ]);

  return excluded.has(normalized);
}

/**
 * Removes duplicate strings while preserving order.
 */
function uniqueStrings(values) {
  return Array.from(new Set(values.filter(Boolean)));
}

/* ============================================================
 * SCROLL HELPERS
 * ============================================================
 */

/**
 * Determines whether a DOM element can scroll vertically.
 */
function isScrollableElement(element) {
  if (!element) {
    return false;
  }

  let style;

  try {
    style = window.getComputedStyle(element);
  } catch (error) {
    return false;
  }

  const overflowY = style.overflowY;

  const allowsScrolling =
    overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";

  const hasScrollableContent = element.scrollHeight > element.clientHeight + 50;

  return allowsScrolling && hasScrollableContent;
}

/**
 * Returns the normal browser scroll element.
 */
function getDocumentScrollElement() {
  return document.scrollingElement || document.documentElement || document.body;
}

/**
 * Tests whether a container represents normal document scrolling.
 */
function isDocumentScrollContainer(container) {
  return (
    container === document.scrollingElement ||
    container === document.documentElement ||
    container === document.body
  );
}

/**
 * Returns current vertical position.
 */
function getScrollTop(container) {
  if (!container) {
    return 0;
  }

  if (isDocumentScrollContainer(container)) {
    return (
      window.scrollY ||
      document.documentElement?.scrollTop ||
      document.body?.scrollTop ||
      0
    );
  }

  return container.scrollTop || 0;
}

/**
 * Returns visible height.
 */
function getClientHeight(container) {
  if (!container) {
    return window.innerHeight;
  }

  if (isDocumentScrollContainer(container)) {
    return window.innerHeight || document.documentElement.clientHeight || 0;
  }

  return container.clientHeight;
}

/**
 * Returns total scrollable height.
 */
function getScrollHeight(container) {
  if (!container) {
    return 0;
  }

  if (isDocumentScrollContainer(container)) {
    return Math.max(
      document.body?.scrollHeight || 0,
      document.documentElement?.scrollHeight || 0,
      document.body?.offsetHeight || 0,
      document.documentElement?.offsetHeight || 0,
      document.body?.clientHeight || 0,
      document.documentElement?.clientHeight || 0
    );
  }

  return container.scrollHeight;
}

/**
 * Directly sets vertical scrolling.
 *
 * Multiple approaches are deliberately used because LinkedIn's
 * layout can vary between versions.
 */
function setScrollTop(container, value) {
  if (!container) {
    return;
  }

  const target = Math.max(0, Number(value) || 0);

  if (isDocumentScrollContainer(container)) {
    try {
      window.scrollTo({
        top: target,
        left: 0,
        behavior: "auto",
      });
    } catch (error) {
      try {
        window.scrollTo(0, target);
      } catch (fallbackError) {
        // Ignore.
      }
    }

    if (document.documentElement) {
      document.documentElement.scrollTop = target;
    }

    if (document.body) {
      document.body.scrollTop = target;
    }

    return;
  }

  try {
    container.scrollTop = target;
  } catch (error) {
    // Continue with scrollTo fallback.
  }

  try {
    if (typeof container.scrollTo === "function") {
      container.scrollTo({
        top: target,
        left: 0,
        behavior: "auto",
      });
    }
  } catch (error) {
    // Ignore.
  }
}

/**
 * Dispatches scroll events as an additional hint to frameworks
 * watching scroll activity.
 */
function dispatchScrollEvents(container) {
  try {
    if (container) {
      container.dispatchEvent(
        new Event("scroll", {
          bubbles: true,
        })
      );
    }
  } catch (error) {
    // Ignore.
  }

  try {
    window.dispatchEvent(new Event("scroll"));
  } catch (error) {
    // Ignore.
  }
}

/* ============================================================
 * SCROLL CONTAINER DISCOVERY
 * ============================================================
 */

/**
 * Finds the element actually responsible for vertical scrolling.
 */
function findScrollContainer() {
  log("========================================");

  log("SEARCHING FOR SCROLL CONTAINER");

  log("========================================");

  const normalScrollElement = getDocumentScrollElement();

  if (normalScrollElement) {
    const documentDistance =
      getScrollHeight(normalScrollElement) -
      getClientHeight(normalScrollElement);

    log("Document scroll candidate:", {
      element: normalScrollElement,
      scrollHeight: getScrollHeight(normalScrollElement),
      clientHeight: getClientHeight(normalScrollElement),
      distance: documentDistance,
    });

    if (documentDistance > 100) {
      log("Using normal document scrolling.");

      return normalScrollElement;
    }
  }

  /**
   * Common structural containers.
   */
  const likelySelectors = [
    "main",
    '[role="main"]',
    "#main",
    ".scaffold-layout",
    ".scaffold-layout__main",
    ".application-outlet",
    "#voyager-feed",
    "body > div",
  ];

  let bestCandidate = null;
  let bestDistance = 0;

  for (const selector of likelySelectors) {
    let elements = [];

    try {
      elements = Array.from(document.querySelectorAll(selector));
    } catch (error) {
      continue;
    }

    for (const element of elements) {
      if (!isScrollableElement(element)) {
        continue;
      }

      const distance = element.scrollHeight - element.clientHeight;

      log("Scrollable candidate:", selector, {
        element,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
        distance,
      });

      if (distance > bestDistance) {
        bestDistance = distance;

        bestCandidate = element;
      }
    }
  }

  if (bestCandidate) {
    log("Selected likely scroll container:", bestCandidate);

    log("Scrollable distance:", bestDistance);

    return bestCandidate;
  }

  /**
   * Last resort:
   * inspect every element and select the one with the largest
   * vertical scrollable distance.
   */
  log("No obvious container found. Scanning DOM...");

  let allElements = [];

  try {
    allElements = Array.from(document.querySelectorAll("*"));
  } catch (error) {
    allElements = [];
  }

  for (const element of allElements) {
    if (!isScrollableElement(element)) {
      continue;
    }

    const distance = element.scrollHeight - element.clientHeight;

    if (distance > bestDistance) {
      bestDistance = distance;

      bestCandidate = element;
    }
  }

  if (bestCandidate) {
    log("Selected largest scrollable DOM element:", bestCandidate);

    log("Scrollable distance:", bestDistance);

    return bestCandidate;
  }

  logWarn("No nested scrolling element found.");

  logWarn("Falling back to document scrolling.");

  return normalScrollElement;
}

/* ============================================================
 * SCROLL INTO VIEW FALLBACK
 * ============================================================
 */

/**
 * Attempts to move further down the DOM using scrollIntoView.
 *
 * This helps when direct scrollTop changes are ignored.
 */
async function scrollIntoViewFallback(currentTop) {
  logWarn("Direct scrolling did not move. Trying scrollIntoView fallback.");

  const selectors = [
    "main section",
    '[role="main"] section',
    "main > div",
    '[role="main"] > div',
    "section",
  ];

  for (const selector of selectors) {
    let candidates = [];

    try {
      candidates = Array.from(document.querySelectorAll(selector));
    } catch (error) {
      continue;
    }

    for (const candidate of candidates) {
      let rect;

      try {
        rect = candidate.getBoundingClientRect();
      } catch (error) {
        continue;
      }

      /**
       * Find something below the current viewport.
       */
      if (rect.top > window.innerHeight * 0.8) {
        try {
          candidate.scrollIntoView({
            behavior: "auto",
            block: "center",
            inline: "nearest",
          });

          log("scrollIntoView fallback used on:", candidate);

          await sleep(CONFIG.scrollDelayMs);

          return true;
        } catch (error) {
          // Keep trying.
        }
      }
    }
  }

  logWarn("scrollIntoView fallback found no suitable target.");

  return false;
}

/* ============================================================
 * FULL PROFILE SCROLL
 * ============================================================
 */

/**
 * Scrolls from top to bottom and waits for LinkedIn to lazy-load
 * content as new sections enter the viewport.
 */
async function scrollPageFromTopToBottom() {
  log("========================================");

  log("FULL PAGE SCROLL START");

  log("========================================");

  const container = findScrollContainer();

  if (!container) {
    logError("Unable to identify a scroll container.");

    reportProgress("❌ Could not find the LinkedIn scroll container.");

    return;
  }

  log("Selected scroll container:", container);

  log("Starting scrollTop:", getScrollTop(container));

  log("Starting scrollHeight:", getScrollHeight(container));

  log("Visible height:", getClientHeight(container));

  reportProgress("⬆️ Returning to the top of the profile...");

  /**
   * Move to top.
   */
  setScrollTop(container, 0);

  dispatchScrollEvents(container);

  await sleep(CONFIG.initialTopWaitMs);

  /**
   * React/LinkedIn occasionally restores a previous position,
   * so force the top a second time.
   */
  setScrollTop(container, 0);

  dispatchScrollEvents(container);

  await sleep(350);

  log("Position after moving to top:", getScrollTop(container));

  let previousHeight = getScrollHeight(container);

  let stableRounds = 0;

  let previousTop = getScrollTop(container);

  reportProgress("↳ Scrolling through the entire profile...");

  for (let round = 1; round <= CONFIG.maxScrollRounds; round++) {
    const currentTop = getScrollTop(container);

    const currentHeight = getScrollHeight(container);

    const clientHeight = getClientHeight(container);

    const maximumTop = Math.max(0, currentHeight - clientHeight);

    const nextTop = Math.min(maximumTop, currentTop + CONFIG.scrollStep);

    log(`Scroll round ${round}:`, {
      currentTop,
      nextTop,
      maximumTop,
      clientHeight,
      scrollHeight: currentHeight,
    });

    setScrollTop(container, nextTop);

    dispatchScrollEvents(container);

    await sleep(CONFIG.scrollDelayMs);

    let newTop = getScrollTop(container);

    let newHeight = getScrollHeight(container);

    let newClientHeight = getClientHeight(container);

    let atBottom =
      newTop + newClientHeight >= newHeight - CONFIG.bottomTolerancePx;

    const heightGrew = newHeight > previousHeight;

    const moved = Math.abs(newTop - currentTop) > 2;

    log(`After scroll round ${round}:`, {
      scrollTop: newTop,
      scrollHeight: newHeight,
      clientHeight: newClientHeight,
      moved,
      atBottom,
      heightGrew,
    });

    /**
     * Content appeared while scrolling.
     */
    if (heightGrew) {
      log(`Document/container grew: ${previousHeight} -> ${newHeight}`);

      previousHeight = newHeight;

      stableRounds = 0;
    }

    /**
     * Direct scrolling failed.
     */
    if (!moved && !atBottom) {
      await scrollIntoViewFallback(currentTop);

      dispatchScrollEvents(container);

      await sleep(CONFIG.scrollDelayMs);

      newTop = getScrollTop(container);

      newHeight = getScrollHeight(container);

      newClientHeight = getClientHeight(container);

      atBottom =
        newTop + newClientHeight >= newHeight - CONFIG.bottomTolerancePx;

      log("After scrollIntoView fallback:", {
        scrollTop: newTop,
        scrollHeight: newHeight,
        atBottom,
      });
    }

    /**
     * If we're at the bottom, wait longer because LinkedIn may
     * append another lazy-loaded section.
     */
    if (atBottom) {
      reportProgress("⏳ Waiting for additional profile content...");

      await sleep(CONFIG.bottomWaitMs);

      const heightAfterWait = getScrollHeight(container);

      const topAfterWait = getScrollTop(container);

      if (heightAfterWait > previousHeight) {
        log(
          `Additional content loaded: ${previousHeight} -> ${heightAfterWait}`
        );

        previousHeight = heightAfterWait;

        stableRounds = 0;

        continue;
      }

      stableRounds += 1;

      log(`Stable bottom round ${stableRounds}/${CONFIG.stableBottomRounds}`);

      if (stableRounds >= CONFIG.stableBottomRounds) {
        log("Bottom remained stable. Profile loading complete.");

        break;
      }

      /**
       * Repeat setting to bottom to help trigger observers.
       */
      setScrollTop(
        container,
        Math.max(0, heightAfterWait - getClientHeight(container))
      );

      dispatchScrollEvents(container);

      previousTop = topAfterWait;
    } else {
      stableRounds = 0;
    }

    previousTop = newTop;
  }

  /**
   * Force final absolute-bottom position.
   */
  const finalHeight = getScrollHeight(container);

  const finalClientHeight = getClientHeight(container);

  const finalTarget = Math.max(0, finalHeight - finalClientHeight);

  setScrollTop(container, finalTarget);

  dispatchScrollEvents(container);

  await sleep(CONFIG.finalWaitMs);

  log("Final scroll information:", {
    scrollTop: getScrollTop(container),
    scrollHeight: getScrollHeight(container),
    clientHeight: getClientHeight(container),
  });

  reportProgress("✓ Finished loading the complete profile.");

  log("========================================");

  log("FULL PAGE SCROLL COMPLETE");

  log("========================================");
}

/* ============================================================
 * GENERIC DOM HELPERS
 * ============================================================
 */

/**
 * Returns first matching element from several selectors.
 */
function findFirst(selectors, root = document) {
  if (!root) {
    return null;
  }

  for (const selector of selectors) {
    let element = null;

    try {
      element = root.querySelector(selector);
    } catch (error) {
      continue;
    }

    if (element) {
      return element;
    }
  }

  return null;
}

/**
 * Finds a section using several defensive selectors.
 */
function findSectionBySelectors(selectors, label) {
  for (const selector of selectors) {
    let section = null;

    try {
      section = document.querySelector(selector);
    } catch (error) {
      continue;
    }

    if (section) {
      log(`${label} section found using:`, selector);

      log(`${label} data-testid:`, section.getAttribute("data-testid"));

      return section;
    }
  }

  logWarn(`${label} section not found.`);

  return null;
}

/* ============================================================
 * EXPERIENCE SECTION
 * ============================================================
 */

function findExperienceSection() {
  return findSectionBySelectors(
    [
      '[data-testid*="profile_ExperienceTopLevelSection"]',

      '[data-testid*="ExperienceTopLevelSection"]',

      'section[data-testid*="Experience"]',
    ],
    "Experience"
  );
}

/* ============================================================
 * EDUCATION SECTION
 * ============================================================
 */

function findEducationSection() {
  return findSectionBySelectors(
    [
      '[data-testid*="profile_EducationTopLevelSection"]',

      '[data-testid*="EducationTopLevelSection"]',

      'section[data-testid*="Education"]',
    ],
    "Education"
  );
}

/* ============================================================
 * COLLECTION ITEMS
 * ============================================================
 */

/**
 * Finds all collection items inside a section.
 *
 * No item limit is applied.
 */
function getCollectionItems(container) {
  if (!container) {
    return [];
  }

  const selectors = [
    '[componentkey*="entity-collection-item"]',

    'div[componentkey*="entity-collection-item"]',

    'li[componentkey*="entity-collection-item"]',
  ];

  for (const selector of selectors) {
    let items = [];

    try {
      items = Array.from(container.querySelectorAll(selector));
    } catch (error) {
      continue;
    }

    if (items.length > 0) {
      log(`Found ${items.length} collection items using:`, selector);

      return items;
    }
  }

  logWarn("No entity collection items found in section.");

  return [];
}

/* ============================================================
 * ITEM TEXT EXTRACTION
 * ============================================================
 */

/**
 * Extracts all useful paragraph text from an Experience
 * or Education collection item.
 */
function extractItemParagraphs(item) {
  if (!item) {
    return [];
  }

  let paragraphs = [];

  try {
    paragraphs = Array.from(item.querySelectorAll("p"));
  } catch (error) {
    return [];
  }

  const texts = paragraphs
    .map((paragraph) => getElementText(paragraph))
    .filter((text) => text && !isExcludedText(text));

  return uniqueStrings(texts);
}

/**
 * Generic processor for every collection item in a section.
 */
function processAllItems(container, label) {
  if (!container) {
    return [];
  }

  const items = getCollectionItems(container);

  if (items.length === 0) {
    logWarn(`${label} exists, but no collection items were found.`);

    return [];
  }

  const results = [];

  items.forEach((item, index) => {
    const paragraphs = extractItemParagraphs(item);

    log(`${label} item ${index + 1}:`, paragraphs);

    if (paragraphs.length > 0) {
      results.push(paragraphs);
    }
  });

  log(`FINAL ${label.toUpperCase()} RESULT:`, results);

  return results;
}

/* ============================================================
 * EXPERIENCE EXTRACTION
 * ============================================================
 */

function processExperienceSection() {
  log("========================================");

  log("STARTING EXPERIENCE EXTRACTION");

  log("========================================");

  reportProgress("💼 Reading all Experience entries...");

  const container = findExperienceSection();

  if (!container) {
    reportProgress("ℹ️ No Experience section detected.");

    return [];
  }

  const results = processAllItems(container, "Experience");

  reportProgress(
    `✓ Experience extraction complete (${results.length} ${
      results.length === 1 ? "entry" : "entries"
    }).`
  );

  return results;
}

/* ============================================================
 * EDUCATION EXTRACTION
 * ============================================================
 */

function processEducationSection() {
  log("========================================");

  log("STARTING EDUCATION EXTRACTION");

  log("========================================");

  reportProgress("🎓 Reading all Education entries...");

  const container = findEducationSection();

  if (!container) {
    log("No Education section available.");

    reportProgress("ℹ️ No Education section detected.");

    return [];
  }

  const results = processAllItems(container, "Education");

  reportProgress(
    `✓ Education extraction complete (${results.length} ${
      results.length === 1 ? "entry" : "entries"
    }).`
  );

  return results;
}

/* ============================================================
 * PROFILE NAME
 * ============================================================
 */

function getProfileName() {
  log("Starting profile name extraction...");

  reportProgress("👤 Reading profile name...");

  const selectors = [
    'a[href*="/in/"] h1',

    "main h1",

    '[role="main"] h1',

    '[data-testid*="profile"] h1',

    'a[href*="/in/"] h2',

    "main h2",

    '[data-testid*="profile"] h2',
  ];

  for (const selector of selectors) {
    let element = null;

    try {
      element = document.querySelector(selector);
    } catch (error) {
      continue;
    }

    if (!element) {
      continue;
    }

    const text = getElementText(element);

    if (text) {
      log("Profile name found:", text);

      reportProgress(`✓ Name found: ${text}`);

      return text;
    }
  }

  logWarn("Profile name not found.");

  reportProgress("❌ Profile name not found.");

  return null;
}

/* ============================================================
 * PROFILE PICTURE
 * ============================================================
 */

function getProfilePictureUrl() {
  log("Starting profile picture extraction...");

  reportProgress("🖼️ Looking for profile picture...");

  const selectors = [
    'div[aria-label="Profile photo"] img[src*="licdn.com"]',

    'img[alt*="profile" i][src*="licdn.com"]',

    'img[alt*="photo" i][src*="licdn.com"]',

    'img[src*="media.licdn.com"]',
  ];

  for (const selector of selectors) {
    let element = null;

    try {
      element = document.querySelector(selector);
    } catch (error) {
      continue;
    }

    if (!element) {
      continue;
    }

    const src =
      element.currentSrc || element.src || element.getAttribute("src");

    if (src) {
      log("Profile picture found:", src);

      reportProgress("✓ Profile picture found.");

      return src;
    }
  }

  logWarn("Profile picture not found.");

  reportProgress("ℹ️ Profile picture not found.");

  return null;
}

/* ============================================================
 * PROFILE DESCRIPTION
 * ============================================================
 */

function getProfileDescription() {
  log("Starting profile description extraction...");

  reportProgress("📝 Reading About section...");

  const selectors = [
    'section[data-testid*="About"] span[data-testid="expandable-text-box"]',

    'section[data-testid*="About"] [data-testid="expandable-text-box"]',

    'span[data-testid="expandable-text-box"]',

    '[data-testid="expandable-text-box"]',
  ];

  for (const selector of selectors) {
    let element = null;

    try {
      element = document.querySelector(selector);
    } catch (error) {
      continue;
    }

    if (!element) {
      continue;
    }

    const clone = element.cloneNode(true);

    try {
      clone.querySelectorAll("button").forEach((button) => {
        button.remove();
      });
    } catch (error) {
      // Ignore.
    }

    const text = getElementText(clone);

    if (text) {
      log("Profile description found.");

      reportProgress("✓ About section found.");

      return text;
    }
  }

  logWarn("Profile description not found.");

  reportProgress("ℹ️ About section not found.");

  return null;
}

/* ============================================================
 * STRUCTURED EXPERIENCE
 * ============================================================
 */

/**
 * Converts one Experience collection item into a structured object.
 *
 * This retains the same basic interpretation as the original script:
 *
 * paragraph 0 -> title
 * paragraph 1 -> company
 * paragraph 2 -> dates
 * paragraph 3 -> location
 * paragraph 4+ -> description / skills
 */
function extractExperienceItem(item) {
  if (!item) {
    return null;
  }

  const paragraphs = extractItemParagraphs(item);

  if (paragraphs.length === 0) {
    return null;
  }

  const result = {
    title: paragraphs[0] || null,

    company: paragraphs[1] || null,

    dates: paragraphs[2] || null,

    location: paragraphs[3] || null,

    description: null,

    skills: [],
  };

  if (paragraphs.length > 4) {
    const additional = paragraphs.slice(4);

    const descriptionParts = [];

    const skillParts = [];

    for (const text of additional) {
      const lower = text.toLowerCase();

      if (
        lower.includes("skills") ||
        lower.includes("skill") ||
        lower.includes("compétences")
      ) {
        skillParts.push(text);
      } else {
        descriptionParts.push(text);
      }
    }

    if (descriptionParts.length > 0) {
      result.description = descriptionParts.join("\n");
    }

    if (skillParts.length > 0) {
      result.skills = skillParts;
    }
  }

  return result;
}

/**
 * Extracts every structured Experience item.
 *
 * No four-item limit.
 */
function getStructuredExperience() {
  log("Starting structured Experience extraction...");

  const container = findExperienceSection();

  if (!container) {
    return [];
  }

  const items = getCollectionItems(container);

  const results = items
    .map((item, index) => {
      log(`Processing structured Experience item ${index + 1}`);

      return extractExperienceItem(item);
    })
    .filter(Boolean);

  log("FINAL STRUCTURED EXPERIENCE:", results);

  return results;
}

/* ============================================================
 * EDUCATION DIAGNOSTICS
 * ============================================================
 */

function debugEducationSection() {
  log("========================================");

  log("EDUCATION DEBUG START");

  log("========================================");

  const container = findEducationSection();

  if (!container) {
    logError("Education container not found.");

    const possibleElements = Array.from(
      document.querySelectorAll("[data-testid]")
    ).filter((element) =>
      (element.getAttribute("data-testid") || "")
        .toLowerCase()
        .includes("education")
    );

    log(
      "Possible Education data-testid elements:",
      possibleElements.map((element) => ({
        testid: element.getAttribute("data-testid"),

        tag: element.tagName,

        text: getElementText(element).substring(0, 200),
      }))
    );

    const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4"))
      .map((heading) => getElementText(heading))
      .filter(Boolean)
      .filter((text) => text.toLowerCase().includes("education"));

    log("Education headings:", headings);

    const educationKeys = Array.from(
      document.querySelectorAll("[componentkey]")
    )
      .map((element) => element.getAttribute("componentkey"))
      .filter(Boolean)
      .filter((key) => key.toLowerCase().includes("education"));

    log("Education componentkeys:", educationKeys);

    const scrollContainer = findScrollContainer();

    log("Current scroll container:", scrollContainer);

    log("Current scrollTop:", getScrollTop(scrollContainer));

    log("Current scrollHeight:", getScrollHeight(scrollContainer));

    log("Current clientHeight:", getClientHeight(scrollContainer));

    log("EDUCATION DEBUG END");

    return;
  }

  log("Education container found:", container);

  log("Education data-testid:", container.getAttribute("data-testid"));

  log("Education componentkey:", container.getAttribute("componentkey"));

  const items = getCollectionItems(container);

  log("Education item count:", items.length);

  items.forEach((item, index) => {
    log("----------------------------------------");

    log(`EDUCATION ITEM ${index + 1}`);

    log("componentkey:", item.getAttribute("componentkey"));

    log("Paragraphs:", extractItemParagraphs(item));

    log("Raw element:", item);
  });

  log("Education container HTML preview:");

  log(container.outerHTML.substring(0, 5000));

  log("========================================");

  log("EDUCATION DEBUG END");

  log("========================================");
}

/* ============================================================
 * PROFILE DETAILS
 * ============================================================
 */

/**
 * Retrieves all profile details.
 *
 * IMPORTANT:
 * The complete page scroll is performed before extracting
 * Experience and Education.
 */
async function getProfileDetails() {
  log("========================================");

  log("GET PROFILE DETAILS START");

  log("========================================");

  reportProgress("🚀 Starting LinkedIn profile extraction...");

  /* ----------------------------------------------------------
   * STEP 1
   * LOAD THE COMPLETE PROFILE
   * ----------------------------------------------------------
   */

  try {
    await scrollPageFromTopToBottom();
  } catch (error) {
    logError("Full-page scrolling failed:", error);

    reportProgress(
      "⚠️ Profile scrolling encountered an error. Extracting available content."
    );
  }

  /* ----------------------------------------------------------
   * STEP 2
   * EXTRACT NAME
   * ----------------------------------------------------------
   */

  const name = getProfileName();

  /* ----------------------------------------------------------
   * STEP 3
   * EXTRACT PROFILE PICTURE
   * ----------------------------------------------------------
   */

  const profilePicUrl = getProfilePictureUrl();

  /* ----------------------------------------------------------
   * STEP 4
   * EXTRACT ABOUT
   * ----------------------------------------------------------
   */

  const description = getProfileDescription();

  /* ----------------------------------------------------------
   * STEP 5
   * EXTRACT ALL EXPERIENCE
   * ----------------------------------------------------------
   */

  const experienceDetails = processExperienceSection();

  /* ----------------------------------------------------------
   * STEP 6
   * EXTRACT ALL EDUCATION
   * ----------------------------------------------------------
   */

  const educationDetails = processEducationSection();

  /* ----------------------------------------------------------
   * FINAL RESULT
   * ----------------------------------------------------------
   */

  const details = {
    name,

    profilePicUrl,

    experienceDetails,

    educationDetails,

    description,
  };

  log("========================================");

  log("FINAL PROFILE DETAILS");

  log("========================================");

  log(details);

  reportProgress("✅ All profile details extracted.");

  log("========================================");

  log("GET PROFILE DETAILS COMPLETE");

  log("========================================");

  return details;
}

/* ============================================================
 * STRUCTURED PROFILE DETAILS
 * ============================================================
 */

async function getProfileDetailsStructured() {
  log("========================================");

  log("STRUCTURED PROFILE EXTRACTION START");

  log("========================================");

  reportProgress("🔍 Starting structured profile extraction...");

  /**
   * getProfileDetails() already performs the complete
   * top-to-bottom loading pass.
   */
  const details = await getProfileDetails();

  /**
   * Extract structured Experience from the now-loaded DOM.
   */
  const structuredExperience = getStructuredExperience();

  const result = {
    ...details,

    structuredExperience,
  };

  log("FINAL STRUCTURED PROFILE DETAILS:", result);

  return result;
}

/* ============================================================
 * MESSAGE LISTENER
 * ============================================================
 */

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  log("========================================");

  log("MESSAGE RECEIVED");

  log("Message:", message);

  log("Sender:", sender);

  log("========================================");

  if (!message || !message.action) {
    logWarn("Message has no action.");

    return;
  }

  /* ========================================================
   * GET PROFILE DETAILS
   * ========================================================
   */

  if (message.action === "getProfileDetails") {
    log("Action: getProfileDetails");

    getProfileDetails()
      .then((details) => {
        log("Sending profile details:");

        log(details);

        sendResponse(details);
      })
      .catch((error) => {
        logError("LinkedIn profile extraction failed:", error);

        sendResponse({
          name: null,

          profilePicUrl: null,

          experienceDetails: [],

          educationDetails: [],

          description: null,

          error: error?.message || String(error),
        });
      });

    /**
     * Keep the Chrome message channel open because
     * getProfileDetails() is asynchronous.
     */
    return true;
  }

  /* ========================================================
   * GET STRUCTURED PROFILE DETAILS
   * ========================================================
   */

  if (message.action === "getProfileDetailsStructured") {
    log("Action: getProfileDetailsStructured");

    getProfileDetailsStructured()
      .then((details) => {
        log("Sending structured profile details:");

        log(details);

        sendResponse(details);
      })
      .catch((error) => {
        logError("LinkedIn structured profile extraction failed:", error);

        sendResponse({
          name: null,

          profilePicUrl: null,

          experienceDetails: [],

          educationDetails: [],

          description: null,

          structuredExperience: [],

          error: error?.message || String(error),
        });
      });

    return true;
  }

  /* ========================================================
   * DEBUG EDUCATION
   * ========================================================
   */

  if (message.action === "debugEducation") {
    log("Action: debugEducation");

    try {
      debugEducationSection();

      sendResponse({
        success: true,
      });
    } catch (error) {
      logError("Education debug failed:", error);

      sendResponse({
        success: false,

        error: error?.message || String(error),
      });
    }

    return true;
  }

  /* ========================================================
   * UNKNOWN ACTION
   * ========================================================
   */

  logWarn("Unknown message action:", message.action);
});
