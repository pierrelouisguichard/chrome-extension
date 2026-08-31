/**
 * ============================================================
 * LINKEDIN PROFILE CONTENT SCRIPT
 * ============================================================
 *
 * Extracts:
 * - Profile name
 * - Profile picture
 * - About / description
 * - Experience
 * - Education
 *
 * Features:
 * - Defensive DOM selectors
 * - LinkedIn lazy-load Education support
 * - Education anchor scrollIntoView()
 * - Only ONE Education lazy-load attempt
 * - Live progress messages to popup
 *
 * LinkedIn's DOM/classes change frequently, so this script
 * intentionally avoids relying heavily on generated CSS classes.
 */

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
 * Sends progress information to popup.js.
 *
 * The popup may have been closed. That is not an error, so
 * failures here are intentionally ignored.
 */
function reportProgress(message) {
  log("PROGRESS:", message);

  try {
    chrome.runtime.sendMessage({
      action: "extractionProgress",
      message,
    });
  } catch (error) {
    // Popup may not currently exist.
  }
}

/* ============================================================
 * TEXT HELPERS
 * ============================================================
 */

/**
 * Normalizes whitespace in extracted text.
 */
function cleanText(text) {
  if (!text) return "";

  return String(text)
    .replace(/\u200B/g, "")
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns text from an element.
 */
function getElementText(element) {
  if (!element) return "";

  return cleanText(element.textContent || "");
}

/**
 * Removes LinkedIn UI-only text.
 */
function isExcludedText(text) {
  const normalized = cleanText(text).toLowerCase();

  if (!normalized) return true;

  const excluded = ["show all", "see more", "more", "see less", "show less"];

  return excluded.some((phrase) => normalized === phrase);
}

/* ============================================================
 * GENERIC SECTION HELPERS
 * ============================================================
 */

/**
 * Finds a LinkedIn section using data-testid.
 */
function findSection(testIdSubstring) {
  log("Looking for section:", testIdSubstring);

  const selector = `[data-testid*="${testIdSubstring}"]`;

  log("Section selector:", selector);

  const section = document.querySelector(selector);

  if (!section) {
    logWarn("Section NOT FOUND:", testIdSubstring);

    return null;
  }

  log("Section FOUND:", testIdSubstring);

  log("Actual data-testid:", section.getAttribute("data-testid"));

  log("Container data-testid:", section.getAttribute("data-testid"));

  log("Section element:", section);

  return section;
}

/* ============================================================
 * ITEM TEXT EXTRACTION
 * ============================================================
 */

/**
 * Extracts text paragraphs from an Experience or Education item.
 */
function extractItemParagraphs(item) {
  if (!item) {
    logWarn("extractItemParagraphs() received empty item");

    return [];
  }

  const paragraphs = Array.from(item.querySelectorAll("p"));

  log("Found paragraphs in item:", paragraphs.length);

  const results = [];

  for (const paragraph of paragraphs) {
    const text = getElementText(paragraph);

    log("Paragraph text:", text);

    if (!text || isExcludedText(text)) {
      log("Skipping paragraph:", text);

      continue;
    }

    if (!results.includes(text)) {
      results.push(text);
    }
  }

  log("Extracted item paragraphs:", results);

  return results;
}

/* ============================================================
 * GENERIC SECTION PROCESSOR
 * ============================================================
 */

/**
 * Extracts collection items from a LinkedIn section.
 */
function processSection(testIdSubstring, maxItems = 4) {
  log("========================================");
  log("Processing section:", testIdSubstring);
  log("Max items:", maxItems);

  const container = findSection(testIdSubstring);

  if (!container) {
    logWarn("Cannot process section because container was not found.");

    return [];
  }

  log("Container HTML preview:", container.outerHTML.substring(0, 2000));

  const itemSelector = '[componentkey*="entity-collection-item"]';

  const items = container.querySelectorAll(itemSelector);

  log("Item selector:", itemSelector);

  log("Number of collection items found:", items.length);

  if (items.length === 0) {
    logWarn("NO collection items found for:", testIdSubstring);

    const allComponentKeys = Array.from(
      container.querySelectorAll("[componentkey]")
    )
      .map((el) => el.getAttribute("componentkey"))
      .filter(Boolean);

    log("All componentkey values inside section:", allComponentKeys);

    return [];
  }

  const results = [];

  Array.from(items)
    .slice(0, maxItems)
    .forEach((item, index) => {
      log("----------------------------------------");

      log(`Processing item ${index + 1}/${Math.min(items.length, maxItems)}`);

      log("Item componentkey:", item.getAttribute("componentkey"));

      const paragraphs = extractItemParagraphs(item);

      log(`Item ${index + 1} extracted paragraphs:`, paragraphs);

      if (paragraphs.length > 0) {
        results.push(paragraphs);
      } else {
        logWarn(`Item ${index + 1} produced no text.`);
      }
    });

  log("----------------------------------------");

  log("FINAL SECTION RESULT:", testIdSubstring);

  log(results);

  log("========================================");

  return results;
}

/* ============================================================
 * EXPERIENCE
 * ============================================================
 */

/**
 * Processes the Experience section.
 */
function processExperienceSection() {
  log("Starting Experience extraction...");

  reportProgress("💼 Reading Experience...");

  const result = processSection("profile_ExperienceTopLevelSection", 4);

  log("Experience extraction result:", result);

  reportProgress(
    `✓ Experience extraction complete (${result.length} ${
      result.length === 1 ? "entry" : "entries"
    }).`
  );

  return result;
}

/* ============================================================
 * EDUCATION
 * ============================================================
 */

/**
 * Finds the actual Education section.
 *
 * IMPORTANT:
 * The lazy-load anchor is NOT considered proof that an
 * Education section exists.
 */
function findEducationSection() {
  const selectors = [
    '[data-testid*="profile_EducationTopLevelSection"]',
    '[data-testid*="EducationTopLevelSection"]',
  ];

  for (const selector of selectors) {
    log("Trying Education section selector:", selector);

    const element = document.querySelector(selector);

    if (element) {
      log("Education section FOUND:", selector);

      log("Education actual data-testid:", element.getAttribute("data-testid"));

      return element;
    }
  }

  log("Education section not currently in DOM.");

  return null;
}

/**
 * Finds LinkedIn's Education lazy-load anchor.
 *
 * IMPORTANT:
 * Finding this anchor does NOT prove that the profile
 * actually has Education.
 */
function findEducationAnchor() {
  log("Looking for Education lazy-load anchor...");

  const selectors = [
    '[componentkey*="profile_education_top_anchor"]',
    '[componentkey*="profile_top_card_education_lazy_anchor"]',
  ];

  for (const selector of selectors) {
    log("Trying Education anchor selector:", selector);

    const anchor = document.querySelector(selector);

    if (!anchor) {
      log("Education anchor not found:", selector);

      continue;
    }

    log("Education lazy-load anchor FOUND:", selector);

    log("Education anchor componentkey:", anchor.getAttribute("componentkey"));

    log("Education anchor element:", anchor);

    return anchor;
  }

  log("No Education lazy-load anchor found.");

  return null;
}

/**
 * Waits for Education section to appear.
 *
 * This does NOT scroll repeatedly.
 */
function waitForEducationSection(timeout = 2500, interval = 100) {
  log(`Waiting for Education section... ${timeout} ms`);

  reportProgress("⏳ Waiting for LinkedIn to load Education...");

  return new Promise((resolve) => {
    const start = Date.now();

    const check = () => {
      const section = findEducationSection();

      if (section) {
        log("Education section appeared!");

        reportProgress("✓ Education section loaded.");

        resolve(section);

        return;
      }

      if (Date.now() - start >= timeout) {
        logWarn("Education section did not appear within timeout.");

        resolve(null);

        return;
      }

      setTimeout(check, interval);
    };

    check();
  });
}

/**
 * Loads Education using LinkedIn's lazy-load anchor.
 *
 * IMPORTANT:
 *
 * There is ONLY ONE lazy-load attempt.
 *
 * If:
 *
 * 1. Education is already loaded -> return it.
 *
 * 2. No Education anchor exists -> assume no Education.
 *
 * 3. Anchor exists -> scroll once and wait once.
 *
 * 4. Education still does not appear -> STOP.
 *
 * This prevents:
 *
 * attempt 1
 * attempt 2
 * attempt 3
 * ...
 * attempt 8
 *
 * on profiles that don't have Education.
 */
async function loadEducationSection() {
  log("========================================");
  log("STARTING EDUCATION LOAD");
  log("========================================");

  reportProgress("🎓 Checking for an Education section...");

  // ----------------------------------------------------------
  // STEP 1
  // Check whether Education already exists.
  // ----------------------------------------------------------

  let section = findEducationSection();

  if (section) {
    log("Education already exists. No scrolling required.");

    reportProgress("✓ Education section already loaded.");

    return section;
  }

  // ----------------------------------------------------------
  // STEP 2
  // Find lazy-load anchor.
  // ----------------------------------------------------------

  reportProgress("🔎 Looking for Education lazy-load anchor...");

  const anchor = findEducationAnchor();

  if (!anchor) {
    log("No Education section and no Education lazy-load anchor.");

    log("Assuming this profile does not have Education.");

    reportProgress("ℹ️ No Education section detected.");

    return null;
  }

  reportProgress("✓ Education lazy-load anchor found.");

  // ----------------------------------------------------------
  // STEP 3
  // Scroll anchor ONCE.
  // ----------------------------------------------------------

  reportProgress("↳ Scrolling to the Education area...");

  try {
    anchor.scrollIntoView({
      behavior: "auto",
      block: "center",
      inline: "nearest",
    });

    log("scrollIntoView() called successfully.");

    reportProgress("✓ Education area reached.");
  } catch (error) {
    logError("Failed to scroll Education anchor:", error);

    reportProgress("❌ Could not scroll to Education.");

    return null;
  }

  // ----------------------------------------------------------
  // STEP 4
  // Wait ONCE.
  // ----------------------------------------------------------

  section = await waitForEducationSection(2500, 100);

  // ----------------------------------------------------------
  // STEP 5
  // Stop if Education did not appear.
  // ----------------------------------------------------------

  if (!section) {
    logWarn(
      "Education section did not load after the single lazy-load attempt."
    );

    logWarn("This profile likely does not have an Education section.");

    reportProgress("ℹ️ No Education section found — continuing without it.");

    return null;
  }

  reportProgress("✓ Education successfully loaded.");

  return section;
}

/**
 * Processes the Education section.
 *
 * Returns [] when the profile does not have Education.
 */
async function processEducationSection() {
  log("========================================");
  log("STARTING EDUCATION EXTRACTION");
  log("========================================");

  reportProgress("🎓 Reading Education...");

  const container = await loadEducationSection();

  // ----------------------------------------------------------
  // No Education section.
  // ----------------------------------------------------------

  if (!container) {
    log("Education section unavailable.");

    log("Returning empty educationDetails without further retries.");

    reportProgress("ℹ️ Education not available — continuing without it.");

    return [];
  }

  // ----------------------------------------------------------
  // Find Education items.
  // ----------------------------------------------------------

  const itemSelectors = [
    '[componentkey*="entity-collection-item"]',
    'div[componentkey*="entity-collection-item"]',
  ];

  let items = [];

  for (const selector of itemSelectors) {
    const found = Array.from(container.querySelectorAll(selector));

    if (found.length > 0) {
      items = found;

      log(`Found ${items.length} Education items using selector:`, selector);

      break;
    }
  }

  // ----------------------------------------------------------
  // No Education items.
  // ----------------------------------------------------------

  if (items.length === 0) {
    logWarn("Education section exists, but no collection items were found.");

    reportProgress("ℹ️ Education section exists, but no entries were found.");

    const componentKeys = Array.from(
      container.querySelectorAll("[componentkey]")
    )
      .map((element) => element.getAttribute("componentkey"))
      .filter(Boolean);

    log("Education componentkeys:", componentKeys);

    const paragraphs = Array.from(container.querySelectorAll("p"))
      .map((p) => getElementText(p))
      .filter(Boolean);

    log("Education paragraph texts:", paragraphs);

    return [];
  }

  // ----------------------------------------------------------
  // Report count.
  // ----------------------------------------------------------

  reportProgress(
    `✓ Found ${items.length} Education ${
      items.length === 1 ? "entry" : "entries"
    }.`
  );

  // ----------------------------------------------------------
  // Extract Education items.
  // ----------------------------------------------------------

  const results = [];

  items.slice(0, 4).forEach((item, index) => {
    log("----------------------------------------");

    log(`Processing Education item ${index + 1}/${Math.min(items.length, 4)}`);

    log("Education item componentkey:", item.getAttribute("componentkey"));

    const paragraphs = extractItemParagraphs(item);

    log(`Education item ${index + 1} paragraphs:`, paragraphs);

    if (paragraphs.length > 0) {
      results.push(paragraphs);

      reportProgress(`✓ Education entry ${index + 1} extracted.`);
    } else {
      logWarn(`Education item ${index + 1} produced no text.`);
    }
  });

  // ----------------------------------------------------------
  // Final result.
  // ----------------------------------------------------------

  log("----------------------------------------");

  log("FINAL EDUCATION RESULT:", results);

  log("Education items extracted:", results.length);

  reportProgress(
    `✓ Education extraction complete (${results.length} ${
      results.length === 1 ? "entry" : "entries"
    }).`
  );

  log("========================================");

  return results;
}

/* ============================================================
 * PROFILE NAME
 * ============================================================
 */

/**
 * Attempts to extract the profile name.
 */
function getProfileName() {
  log("Starting profile name extraction...");

  reportProgress("👤 Reading profile name...");

  const selectors = [
    'a[href*="/in/"] h1',
    'a[href*="/in/"] h2',
    "main h1",
    "main h2",
    '[data-testid*="profile"] h1',
    '[data-testid*="profile"] h2',
  ];

  for (const selector of selectors) {
    log("Trying name selector:", selector);

    const element = document.querySelector(selector);

    if (!element) {
      log("No element found for selector:", selector);

      continue;
    }

    const text = getElementText(element);

    log("Name candidate:", text);

    if (text) {
      log("Profile name FOUND:", text);

      reportProgress(`✓ Name found: ${text}`);

      return text;
    }
  }

  logWarn("Profile name NOT FOUND");

  reportProgress("❌ Profile name not found.");

  return null;
}

/* ============================================================
 * PROFILE PICTURE
 * ============================================================
 */

/**
 * Attempts to extract profile picture URL.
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
    log("Trying profile picture selector:", selector);

    const element = document.querySelector(selector);

    if (!element) {
      log("No profile image found for selector:", selector);

      continue;
    }

    const src =
      element.currentSrc || element.src || element.getAttribute("src");

    log("Profile picture candidate:", src);

    if (src) {
      log("Profile picture FOUND");

      reportProgress("✓ Profile picture found.");

      return src;
    }
  }

  logWarn("Profile picture NOT FOUND");

  reportProgress("ℹ️ Profile picture not found.");

  return null;
}

/* ============================================================
 * PROFILE DESCRIPTION
 * ============================================================
 */

/**
 * Extracts About / description text.
 */
function getProfileDescription() {
  log("Starting profile description extraction...");

  reportProgress("📝 Reading About section...");

  const candidates = [
    'section[data-testid*="About"] span[data-testid="expandable-text-box"]',
    'span[data-testid="expandable-text-box"]',
    '[data-testid="expandable-text-box"]',
  ];

  for (const selector of candidates) {
    log("Trying description selector:", selector);

    const element = document.querySelector(selector);

    if (!element) {
      log("No description element found for selector:", selector);

      continue;
    }

    log("Description element FOUND:", element);

    const clone = element.cloneNode(true);

    clone.querySelectorAll("button").forEach((button) => {
      log("Removing button from description clone:", button);

      button.remove();
    });

    const text = getElementText(clone);

    log("Description candidate:", text);

    if (text) {
      log("Profile description FOUND");

      reportProgress("✓ About section found.");

      return text;
    }
  }

  logWarn("Profile description NOT FOUND");

  reportProgress("ℹ️ About section not found.");

  return null;
}

/* ============================================================
 * STRUCTURED EXPERIENCE
 * ============================================================
 */

/**
 * Extracts a structured Experience item.
 */
function extractExperienceItem(item) {
  if (!item) {
    logWarn("extractExperienceItem() received empty item");

    return null;
  }

  log("Extracting structured experience item...");

  log("Experience item:", item);

  const paragraphs = Array.from(item.querySelectorAll("p"))
    .map((p) => getElementText(p))
    .filter((text) => text && !isExcludedText(text));

  log("Structured experience paragraphs:", paragraphs);

  if (paragraphs.length === 0) {
    logWarn("Structured experience item has no paragraphs");

    return null;
  }

  const result = {
    title: paragraphs[0] || null,

    company: paragraphs[1] || null,

    dates: null,

    location: null,

    description: null,

    skills: [],
  };

  /**
   * LinkedIn experience entries generally follow:
   *
   * p 0 = title
   * p 1 = company / employment type
   * p 2 = dates
   * p 3 = location
   * p 4+ = description / skills
   */

  if (paragraphs[2]) {
    result.dates = paragraphs[2];
  }

  if (paragraphs[3]) {
    result.location = paragraphs[3];
  }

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

    if (descriptionParts.length) {
      result.description = descriptionParts.join("\n");
    }

    if (skillParts.length) {
      result.skills = skillParts;
    }
  }

  log("Structured experience result:", result);

  return result;
}

/**
 * Extracts structured Experience data.
 */
function getStructuredExperience() {
  log("Starting structured Experience extraction...");

  const container = findSection("profile_ExperienceTopLevelSection");

  if (!container) {
    logWarn("Structured Experience container not found");

    return [];
  }

  const selector = 'div[componentkey*="entity-collection-item"]';

  const items = Array.from(container.querySelectorAll(selector));

  log("Structured Experience items found:", items.length);

  const results = items
    .slice(0, 4)
    .map((item, index) => {
      log(`Processing structured Experience item ${index + 1}`);

      return extractExperienceItem(item);
    })
    .filter(Boolean);

  log("FINAL structured Experience result:", results);

  return results;
}

/* ============================================================
 * EDUCATION DIAGNOSTICS
 * ============================================================
 */

/**
 * Detailed Education diagnostic.
 *
 * This does NOT attempt to load Education.
 *
 * It simply reports what currently exists in the DOM.
 */
function debugEducationSection() {
  log("========================================");
  log("EDUCATION DEBUG START");
  log("========================================");

  const testId = "profile_EducationTopLevelSection";

  const selector = `[data-testid*="${testId}"]`;

  log("Education selector:", selector);

  const container = document.querySelector(selector);

  if (!container) {
    logError("Education container NOT FOUND");

    const possibleElements = Array.from(
      document.querySelectorAll("[data-testid]")
    ).filter((el) =>
      (el.getAttribute("data-testid") || "").toLowerCase().includes("education")
    );

    log(
      "Possible education-related data-testid elements:",
      possibleElements.map((el) => ({
        testid: el.getAttribute("data-testid"),

        tag: el.tagName,

        text: getElementText(el).substring(0, 200),
      }))
    );

    const headings = Array.from(document.querySelectorAll("h1, h2, h3, h4"))
      .map((heading) => getElementText(heading))
      .filter(Boolean)
      .filter((text) => text.toLowerCase().includes("education"));

    log("Education headings found:", headings);

    const educationKeys = Array.from(
      document.querySelectorAll("[componentkey]")
    )
      .map((element) => element.getAttribute("componentkey"))
      .filter(Boolean)
      .filter((key) => key.toLowerCase().includes("education"));

    log("Education-related componentkeys:", educationKeys);

    log("Current scroll position:", window.scrollY);

    log("Current document height:", document.documentElement.scrollHeight);

    log("EDUCATION DEBUG END");

    return;
  }

  log("Education container FOUND");

  log("Education data-testid:", container.getAttribute("data-testid"));

  log("Education componentkey:", container.getAttribute("componentkey"));

  const items = Array.from(
    container.querySelectorAll('[componentkey*="entity-collection-item"]')
  );

  log("Education collection item count:", items.length);

  items.forEach((item, index) => {
    log("----------------------------------------");

    log(`EDUCATION ITEM ${index + 1}`);

    log("componentkey:", item.getAttribute("componentkey"));

    const paragraphs = Array.from(item.querySelectorAll("p"));

    log("Paragraph count:", paragraphs.length);

    paragraphs.forEach((paragraph, paragraphIndex) => {
      log(`Paragraph ${paragraphIndex + 1}:`, getElementText(paragraph));
    });

    log("Raw item:", item);
  });

  const allParagraphs = Array.from(container.querySelectorAll("p")).map((p) =>
    getElementText(p)
  );

  log("ALL education paragraph texts:", allParagraphs);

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
 * @returns {Object}
 */
async function getProfileDetails() {
  log("========================================");
  log("GET PROFILE DETAILS START");
  log("========================================");

  reportProgress("🚀 Starting LinkedIn profile extraction...");

  // ----------------------------------------------------------
  // NAME
  // ----------------------------------------------------------

  const name = getProfileName();

  // ----------------------------------------------------------
  // PROFILE PICTURE
  // ----------------------------------------------------------

  const profilePicUrl = getProfilePictureUrl();

  // ----------------------------------------------------------
  // ABOUT
  // ----------------------------------------------------------

  const description = getProfileDescription();

  // ----------------------------------------------------------
  // EXPERIENCE
  // ----------------------------------------------------------

  const experienceDetails = processExperienceSection();

  // ----------------------------------------------------------
  // EDUCATION
  //
  // This function performs at most ONE lazy-load attempt.
  // ----------------------------------------------------------

  const educationDetails = await processEducationSection();

  // ----------------------------------------------------------
  // FINAL OBJECT
  // ----------------------------------------------------------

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

/**
 * Optional helper for consumers that want structured
 * Experience data.
 */
async function getProfileDetailsStructured() {
  log("Starting structured profile extraction...");

  reportProgress("🔍 Starting structured profile extraction...");

  const details = await getProfileDetails();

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

/**
 * Listen for requests from popup/background script.
 */
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  log("========================================");
  log("MESSAGE RECEIVED");
  log("Message:", message);
  log("Sender:", sender);
  log("========================================");

  if (!message || !message.action) {
    logWarn("Message has no action");

    return;
  }

  /* ========================================================
   * GET PROFILE DETAILS
   * ========================================================
   */

  if (message.action === "getProfileDetails") {
    log("Action: getProfileDetails");

    /**
     * IMPORTANT:
     *
     * getProfileDetails() is async because Education may
     * need one lazy-load wait.
     */
    getProfileDetails()
      .then((details) => {
        log("Sending profile details to background/popup:");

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

          error: error.message || String(error),
        });
      });

    /**
     * Keep the message channel open because the response
     * happens asynchronously.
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

          error: error.message || String(error),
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

        error: error.message || String(error),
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
