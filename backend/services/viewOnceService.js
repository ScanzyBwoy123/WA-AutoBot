'use strict';

// View-once content is intentionally not downloaded or forwarded.
// Incoming view-once messages are detected by MediaEngine and reported
// to the account owner without copying the protected media.
async function handleViewOnce(client, message) {
  if (!message) return false;
  console.log('[ViewOnce] Content extraction is disabled; view-once media is not copied.');
  return false;
}

module.exports = { handleViewOnce };
