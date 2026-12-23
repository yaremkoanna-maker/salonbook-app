function wrapPromptData(tag, text) {
  if (typeof tag !== "string" || !/^[a-z][a-z0-9_]*$/.test(tag)) {
    throw new TypeError("Prompt data tag must be a lowercase identifier.");
  }
  if (typeof text !== "string") {
    throw new TypeError("Prompt data must be a string.");
  }

  const closingTag = new RegExp(`</\\s*${tag}\\s*>`, "gi");
  const safeText = text.replace(closingTag, "");
  return `<${tag}>\n${safeText}\n</${tag}>`;
}

module.exports = { wrapPromptData };
