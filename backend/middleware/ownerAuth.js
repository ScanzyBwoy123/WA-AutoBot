'use strict';

// This middleware is for trusted server-side WhatsApp message contexts only.
// Never accept sender identity from an HTTP request body or query string.
module.exports = function ownerAuth(req, res, next) {
  const configuredOwner = String(process.env.OWNER_NUMBER || '').replace(/\\D/g, '');
  const trustedSender = String(
    req.auth?.senderNumber ||
    req.whatsapp?.senderNumber ||
    ''
  ).replace(/\\D/g, '');

  if (
    configuredOwner &&
    trustedSender &&
    trustedSender === configuredOwner
  ) {
    return next();
  }

  return res.status(403).json({
    success: false,
    error: 'Unauthorized: verified owner identity is required.'
  });
};
