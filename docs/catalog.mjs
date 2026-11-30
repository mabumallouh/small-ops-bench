// Preserve links to the original finance tools after moving them into /finance/.
function redirectLegacyTool() {
  if (['#seats', '#margin', '#drift'].includes(location.hash)) {
    location.replace(new URL(`finance/${location.hash}`, location.href));
  }
}
window.addEventListener('hashchange', redirectLegacyTool);
redirectLegacyTool();
