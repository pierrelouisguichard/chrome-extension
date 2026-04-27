function processExperienceSection() {
  return processSection("profile_ExperienceTopLevelSection");
}

function processEducationSection() {
  return processSection("profile_EducationTopLevelSection");
}

function processSection(testIdSubstring) {
  const container = document.querySelector(`[data-testid*="${testIdSubstring}"]`);
  if (!container) return [];

  const items = container.querySelectorAll('div[componentkey*="entity-collection-item"]');
  const excluded = ["show all", "see more"];
  const results = [];

  Array.from(items).slice(0, 4).forEach((item) => {
    const texts = Array.from(item.querySelectorAll("p"))
      .map((p) => p.textContent.trim())
      .filter((t) => t && !excluded.some((phrase) => t.toLowerCase().includes(phrase)));
    if (texts.length > 0) results.push(texts);
  });

  return results;
}

/**
 * Retrieves profile details from the page.
 * @returns {Object} An object containing the profile details.
 */
function getProfileDetails() {
  const nameElement = document.querySelector(
    'a[href*="linkedin.com/in/"] h2'
  );

  const profilePicElement = document.querySelector(
    'div[aria-label="Profile photo"] img[src*="licdn.com"]'
  );

  const descriptionElement = document.querySelector(
    "span[data-testid='expandable-text-box']"
  );
  const experienceDetails = processExperienceSection();
  const educationDetails = processEducationSection();
  const name = nameElement ? nameElement.textContent.trim() : null;
  const profilePicUrl = profilePicElement ? profilePicElement.src : null;
  const description = descriptionElement
    ? Array.from(descriptionElement.childNodes)
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent.trim())
        .filter((t) => t.length > 0)
        .join("\n")
    : null;

  return {
    name,
    profilePicUrl,
    experienceDetails,
    educationDetails,
    description,
  };
}

// Listens for messages from the extension background script and sends profile details in response.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === "getProfileDetails") {
    const details = getProfileDetails();
    sendResponse(details);
  }
});
