/**
 * ============================================================
 * POPUP.JS
 * LinkedIn Profile Extractor
 * ============================================================
 */

const status = document.getElementById("status");
const logNameButton = document.getElementById("logName");

/**
 * Update the popup status.
 */
function updateStatus(message) {
  if (!status) return;

  status.innerText = message;

  console.log("[Popup]", message);
}

/**
 * Add a progress message without replacing previous messages.
 */
function appendStatus(message) {
  if (!status) return;

  const line = document.createElement("div");
  line.innerText = message;

  status.appendChild(line);

  console.log("[Popup]", message);
}

/**
 * Clear popup status.
 */
function clearStatus() {
  if (!status) return;

  status.innerHTML = "";
}

/**
 * Listen for progress messages from content.js.
 */
chrome.runtime.onMessage.addListener((message) => {
  if (!message) return;

  if (message.action === "extractionProgress") {
    appendStatus(message.message);
  }
});

/**
 * ============================================================
 * LOG PROFILE BUTTON
 * ============================================================
 */

logNameButton.addEventListener("click", async () => {
  clearStatus();

  appendStatus("🚀 Starting LinkedIn profile extraction...");

  // ----------------------------------------------------------
  // Get active tab.
  // ----------------------------------------------------------

  chrome.tabs.query(
    {
      active: true,
      currentWindow: true,
    },
    async (tabs) => {
      if (chrome.runtime.lastError) {
        updateStatus(
          `❌ Error querying tabs: ${chrome.runtime.lastError.message}`
        );

        return;
      }

      if (!tabs || !tabs[0]) {
        updateStatus("❌ No active tab found.");

        return;
      }

      const tab = tabs[0];

      appendStatus("🔎 Checking active LinkedIn tab...");

      // --------------------------------------------------------
      // Send request to content script.
      // --------------------------------------------------------

      chrome.tabs.sendMessage(
        tab.id,
        {
          action: "getProfileDetails",
        },
        async (response) => {
          if (chrome.runtime.lastError) {
            updateStatus(
              `❌ Error communicating with LinkedIn page: ${chrome.runtime.lastError.message}`
            );

            return;
          }

          if (!response) {
            updateStatus("❌ No response received from the LinkedIn page.");

            return;
          }

          console.log("Received profile response:", response);

          // ----------------------------------------------------
          // Check extraction error.
          // ----------------------------------------------------

          if (response.error) {
            updateStatus(`❌ Extraction failed: ${response.error}`);

            return;
          }

          // ----------------------------------------------------
          // Make sure name exists.
          // ----------------------------------------------------

          if (!response.name) {
            updateStatus("❌ Could not find the LinkedIn profile name.");

            return;
          }

          appendStatus(`✓ Profile extraction complete: ${response.name}`);

          // ----------------------------------------------------
          // Create VCF.
          // ----------------------------------------------------

          try {
            appendStatus("📄 Creating VCF contact...");

            const vcfContent = await createVcf(
              tab,
              response.name.trim(),
              response.profilePicUrl,
              response.description,
              response.experienceDetails,
              response.educationDetails
            );

            console.log("Generated VCF content:", vcfContent);

            appendStatus("✓ VCF created successfully.");

            // --------------------------------------------------
            // Download VCF.
            // --------------------------------------------------

            appendStatus("⬇️ Downloading contact...");

            const blob = new Blob([vcfContent], {
              type: "text/vcard",
            });

            const url = URL.createObjectURL(blob);

            const a = document.createElement("a");

            a.href = url;
            a.download = `${response.name.trim()}.vcf`;

            document.body.appendChild(a);

            a.click();

            document.body.removeChild(a);

            URL.revokeObjectURL(url);

            appendStatus(`✅ Downloaded: ${response.name.trim()}.vcf`);
          } catch (error) {
            console.error("Error generating VCF:", error);

            appendStatus(`❌ Error generating VCF: ${error.message}`);
          }
        }
      );
    }
  );
});

/**
 * ============================================================
 * NAME HELPERS
 * ============================================================
 */

function splitFullName(fullName) {
  fullName = fullName.trim();

  const nameParts = fullName.split(/\s+/);

  const result = {
    firstName: "",
    lastName: "",
  };

  if (nameParts.length === 1) {
    result.firstName = nameParts[0];
  } else if (nameParts.length > 1) {
    result.firstName = nameParts[0];
    result.lastName = nameParts[nameParts.length - 1];
  }

  return result;
}

/**
 * ============================================================
 * PROFILE IMAGE
 * ============================================================
 */

async function getBase64Image(url) {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`Failed to fetch profile image: ${response.status}`);
  }

  const blob = await response.blob();

  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.readAsDataURL(blob);

    reader.onloadend = () => {
      const result = reader.result || "";

      const parts = result.split(",");

      resolve(parts.length > 1 ? parts[1] : "");
    };

    reader.onerror = reject;
  });
}

/**
 * ============================================================
 * VCF CREATION
 * ============================================================
 */

async function createVcf(
  tab,
  name,
  profilePicUrl,
  description,
  experience,
  education
) {
  const tabUrl = tab.url || "";

  let vcfContent = `BEGIN:VCARD\n` + `VERSION:3.0\n`;

  // ----------------------------------------------------------
  // Full name.
  // ----------------------------------------------------------

  vcfContent += `FN:${escapeVcfText(name)}\n`;

  const arrFullName = splitFullName(name);

  vcfContent +=
    `N:${escapeVcfText(arrFullName.lastName)};` +
    `${escapeVcfText(arrFullName.firstName)};;;\n`;

  // ----------------------------------------------------------
  // Profile picture.
  // ----------------------------------------------------------

  if (profilePicUrl) {
    try {
      const base64Photo = await getBase64Image(profilePicUrl);

      if (base64Photo) {
        vcfContent += `PHOTO;ENCODING=b;TYPE=JPEG:${base64Photo}\n`;
      }
    } catch (error) {
      console.error("Error fetching profile picture:", error);
    }
  }

  // ----------------------------------------------------------
  // First experience.
  // ----------------------------------------------------------

  let org = "";
  let title = "";

  if (
    Array.isArray(experience) &&
    experience.length > 0 &&
    Array.isArray(experience[0])
  ) {
    const firstExperience = experience[0];

    title = firstExperience[0] || "";

    if (firstExperience[1]) {
      org = firstExperience[1];
    }

    // Remove employment type.
    //
    // Example:
    // Howden Belgium · Full-time
    //
    // becomes:
    // Howden Belgium
    if (org.includes("·")) {
      org = org.split("·")[0].trim();
    }
  }

  if (org) {
    vcfContent += `ORG:${escapeVcfText(org)}\n`;
  }

  if (title) {
    vcfContent += `TITLE:${escapeVcfText(title)}\n`;
  }

  // ----------------------------------------------------------
  // Notes.
  // ----------------------------------------------------------

  let noteContent = "";

  if (description) {
    noteContent += "-------- ABOUT --------\n";

    noteContent += description;
  }

  // ----------------------------------------------------------
  // Experience.
  // ----------------------------------------------------------

  if (Array.isArray(experience) && experience.length > 0) {
    noteContent += "\n\n-------- EXPERIENCE --------\n";

    noteContent += formatList(experience);
  }

  // ----------------------------------------------------------
  // Education.
  //
  // If there is no Education section this simply does
  // nothing.
  // ----------------------------------------------------------

  if (Array.isArray(education) && education.length > 0) {
    noteContent += "\n\n-------- EDUCATION --------\n";

    noteContent += formatList(education);
  }

  // ----------------------------------------------------------
  // Add notes.
  // ----------------------------------------------------------

  if (noteContent) {
    vcfContent += `NOTE:${escapeVcfText(noteContent)}\n`;
  }

  // ----------------------------------------------------------
  // LinkedIn profile URL.
  // ----------------------------------------------------------

  if (tabUrl) {
    vcfContent += `URL:${escapeVcfText(tabUrl)}\n`;
  }

  vcfContent += `END:VCARD`;

  return vcfContent;
}

/**
 * ============================================================
 * VCF TEXT HELPERS
 * ============================================================
 */

function escapeVcfText(text) {
  if (!text) return "";

  return String(text)
    .replace(/\\/g, "\\\\")
    .replace(/\r?\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Format arrays extracted from LinkedIn.
 */
function formatList(list) {
  if (!Array.isArray(list) || list.length === 0) {
    return "";
  }

  return list
    .filter(Array.isArray)
    .map((subList) => subList.filter(Boolean).join("\n"))
    .join("\n\n");
}
