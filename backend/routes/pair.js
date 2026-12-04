const express = require('express');

const router = express.Router();

const multiAccountService =
  require('../services/multiAccountService');

const multiAccountWhatsApp =
  require('../services/multiAccountWhatsAppService');

/*
 * Register an account for the administrator-controlled pairing flow.
 * The route is protected by requireAdmin in server.js.
 */
router.post('/register', (req, res) => {
  try {
    const phone = multiAccountService.normalizeNumber(req.body?.phone || '');

    if (!multiAccountService.isValidPhoneNumber(phone)) {
      return res.status(400).json({
        success: false,
        message: 'Enter a valid WhatsApp phone number in international format.'
      });
    }

    const result = multiAccountService.createAccount(phone);

    if (!result.success) {
      return res.status(400).json({
        success: false,
        message: result.message || 'Unable to register this account.'
      });
    }

    return res.status(result.existing ? 200 : 201).json({
      success: true,
      existing: result.existing === true,
      data: {
        account: multiAccountService.getPublicAccount(phone)
      }
    });
  } catch (error) {
    console.error('[Pair API] Registration error:', error?.stack || error);
    return res.status(500).json({
      success: false,
      message: 'Unable to register this account.'
    });
  }
});

/*
 * Get pairing code.
 */
router.get('/pairing-code/:phone', (req, res) => {
  try {
    const phone =
      multiAccountService.normalizeNumber(
        req.params.phone
      );

    const account =
      multiAccountService.checkAccount(phone);

    if (!account.exists) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.'
      });
    }

    if (!account.active) {
      return res.status(403).json({
        success: false,
        message: 'Account is inactive.'
      });
    }

    const pairing =
      multiAccountWhatsApp.getPairingCode(phone);

    return res.json({
      success: true,
      data: {
        phone,
        available: pairing.available,
        pairingCode: pairing.pairingCode
      }
    });

  } catch (error) {
    console.error(
      '[Pair API] Pairing code error:',
      error?.stack || error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to retrieve pairing code.'
    });
  }
});

/*
 * Get WhatsApp connection status.
 */
router.get('/status/:phone', (req, res) => {
  try {
    const phone =
      multiAccountService.normalizeNumber(
        req.params.phone
      );

    const account =
      multiAccountService.checkAccount(phone);

    if (!account.exists) {
      return res.status(404).json({
        success: false,
        message: 'Account not found.'
      });
    }

    const whatsappStatus =
      multiAccountWhatsApp.getStatus(phone);

    return res.json({
      success: true,
      data: {
        account:
          multiAccountService.getPublicAccount(phone),
        whatsapp: whatsappStatus
      }
    });

  } catch (error) {
    console.error(
      '[Pair API] Status error:',
      error?.stack || error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to check account status.'
    });
  }
});

/*
 * Disconnect a WhatsApp account.
 */
router.post('/disconnect', async (req, res) => {
  try {
    const { phone } = req.body || {};

    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Phone number is required.'
      });
    }

    const normalized =
      multiAccountService.normalizeNumber(phone);

    const result =
      await multiAccountWhatsApp.disconnectAccount(
        normalized
      );

    return res.json(result);

  } catch (error) {
    console.error(
      '[Pair API] Disconnect error:',
      error?.stack || error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to disconnect account.'
    });
  }
});

/*
 * Development statistics.
 */
router.get('/stats', (req, res) => {
  try {
    return res.json({
      success: true,
      data: {
        accounts: multiAccountService.getStats(),
        whatsapp: multiAccountWhatsApp.getStats()
      }
    });

  } catch (error) {
    console.error(
      '[Pair API] Stats error:',
      error?.stack || error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to load statistics.'
    });
  }
});

/*
 * Development account list.
 */
router.get('/accounts', (req, res) => {
  try {
    return res.json({
      success: true,
      data: multiAccountService.getAllAccounts().map(account => ({
        phone: account.phone,
        status: account.status,
        connected: account.connected === true,
        connecting: account.connecting === true,
        autoView: account.autoView === true,
        autoLike: account.autoLike === true,
        createdAt: account.createdAt || null,
        updatedAt: account.updatedAt || null
      }))
    });

  } catch (error) {
    console.error(
      '[Pair API] Accounts error:',
      error?.stack || error
    );

    return res.status(500).json({
      success: false,
      message: 'Unable to load accounts.'
    });
  }
});

module.exports = router;
