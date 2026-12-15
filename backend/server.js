'use strict';
require('dotenv').config();
/*
|--------------------------------------------------------------------------
| WA-AutoBot BACKEND SERVER
|--------------------------------------------------------------------------
| Bot-Hosting-compatible entry point with PORT fallback.
|
| IMPORTANT:
| 1. HTTP server starts first.
| 2. WhatsApp restoration runs in the background.
| 3. WhatsApp errors cannot terminate the HTTP server.
|--------------------------------------------------------------------------
*/

const express = require('express');
const cors = require('cors');
const multiAccountService =
  require('./services/multiAccountService');

const multiAccountWhatsApp =
  require('./services/multiAccountWhatsAppService');
const statusEngine =
  require('./services/statusEngine');
const taskScheduler =
  require('./services/taskScheduler');
const statusGrowthEngine =
  require('./services/statusGrowthEngine');

/*
|--------------------------------------------------------------------------
| EXPRESS APPLICATION
|--------------------------------------------------------------------------
*/

const app = express();
app.use(cors({
  origin: [
    'https://phenomenal-starburst-cd9078.netlify.app',
    'http://localhost:5173',
    'http://localhost:3000',
    'https://scanzybwoy123.github.io',
    ...String(process.env.ADMIN_ALLOWED_ORIGINS || '')
      .split(',')
      .map(origin => origin.trim())
      .filter(Boolean)
  ],
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.use(express.json({
  limit: '10mb'
}));
const path = require('path');
const fs = require('fs');

const pairRouter =
  require('./routes/pair');
const publicPairRouter =
  require('./routes/publicPair');
const authRouter = require('./routes/auth');
const { requireAdmin } = require('./middleware/adminAuth');

const frontendSourceDir =
  path.join(__dirname, '..', 'frontend');
const frontendBuildDir =
  path.join(frontendSourceDir, 'dist');
const frontendDir =
  fs.existsSync(path.join(frontendBuildDir, 'index.html'))
    ? frontendBuildDir
    : frontendSourceDir;

app.use(express.static(frontendDir));

app.get('/pair', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.sendFile(
    path.join(frontendSourceDir, 'pair.html')
  );
});

app.use('/api/auth', authRouter);
// Public customer pairing exposes only registration, start, and status operations.
app.use('/api/public-pair', publicPairRouter);
// All API endpoints other than the explicit auth routes require an admin session.
app.use('/api', requireAdmin);
app.use('/api/pair', pairRouter);
app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));
/* ============================================================
 * DASHBOARD DATA ROUTES
 * Connect the React dashboard to the existing backend data.
 * ============================================================ */

const db = require('./database/db');
const statusGrowthAccount = phone => {
  const normalized = multiAccountService.normalizeNumber(phone);
  if (!normalized) return { error: 'A valid WhatsApp account number is required.', status: 400 };
  const account = multiAccountService.getAccount(normalized);
  if (!account) return { error: 'WhatsApp account not found.', status: 404 };
  const access = multiAccountService.getAccountAccess(normalized);
  if (!access.allowed) return { error: access.message, status: 403 };
  return { phone: normalized, account };
};

app.get('/api/status-growth/:phone/audience', (req, res) => {
  try {
    const account = statusGrowthAccount(req.params.phone);
    if (account.error) return res.status(account.status).json({ success: false, error: account.error });
    return res.json({ success: true, data: statusGrowthEngine.listAudience(account.phone) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error?.message || 'Could not load audience.' });
  }
});

app.post('/api/status-growth/:phone/audience', (req, res) => {
  try {
    const account = statusGrowthAccount(req.params.phone);
    if (account.error) return res.status(account.status).json({ success: false, error: account.error });
    const contact = statusGrowthEngine.addAudience(account.phone, {
      phone: req.body?.phone,
      consent: req.body?.consent === true,
      source: req.body?.source
    });
    return res.status(201).json({ success: true, data: contact });
  } catch (error) {
    return res.status(400).json({ success: false, error: error?.message || 'Could not add customer.' });
  }
});

app.delete('/api/status-growth/:phone/audience/:contactPhone', (req, res) => {
  try {
    const account = statusGrowthAccount(req.params.phone);
    if (account.error) return res.status(account.status).json({ success: false, error: account.error });
    const removed = statusGrowthEngine.removeAudience(account.phone, req.params.contactPhone);
    return res.json({ success: true, data: { optedOut: removed } });
  } catch (error) {
    return res.status(400).json({ success: false, error: error?.message || 'Could not update audience.' });
  }
});

app.get('/api/status-growth/:phone/campaigns', (req, res) => {
  try {
    const account = statusGrowthAccount(req.params.phone);
    if (account.error) return res.status(account.status).json({ success: false, error: account.error });
    return res.json({ success: true, data: statusGrowthEngine.listCampaigns(account.phone) });
  } catch (error) {
    return res.status(400).json({ success: false, error: error?.message || 'Could not load campaigns.' });
  }
});

app.post('/api/status-growth/:phone/campaigns', (req, res) => {
  try {
    const account = statusGrowthAccount(req.params.phone);
    if (account.error) return res.status(account.status).json({ success: false, error: account.error });
    if (!req.body?.scheduledAt && !multiAccountWhatsApp.isConnected(account.phone)) {
      return res.status(409).json({ success: false, error: 'Connect this WhatsApp account before publishing a status.' });
    }
    const campaign = statusGrowthEngine.createCampaign({
      accountPhone: account.phone,
      text: req.body?.text,
      scheduledAt: req.body?.scheduledAt
    });
    return res.status(201).json({ success: true, data: campaign });
  } catch (error) {
    return res.status(400).json({ success: false, error: error?.message || 'Could not create campaign.' });
  }
});


app.get('/api/commands', (req, res) => {
  try {
    const router =
      multiAccountWhatsApp.getCommandRouter();

    const names =
      router &&
      typeof router.getCommandNames === 'function'
        ? router.getCommandNames()
        : [];

    return res.status(200).json({
      success: true,
      data: names
    });

  } catch (error) {
    console.error(
      '[API] Commands list error:',
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error?.message ||
        'Failed to get commands'
    });
  }
});


app.get('/api/settings', (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      data: db.getSettings()
    });

  } catch (error) {
    console.error(
      '[API] Settings error:',
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error?.message ||
        'Failed to get settings'
    });
  }
});


app.put('/api/settings', (req, res) => {
  try {
    const settings =
      db.updateSettings(
        req.body || {}
      );

    return res.status(200).json({
      success: true,
      data: settings
    });

  } catch (error) {
    console.error(
      '[API] Update settings error:',
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error?.message ||
        'Failed to update settings'
    });
  }
});


app.get('/api/activity', (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      data: db.getActivities()
    });

  } catch (error) {
    console.error(
      '[API] Activity error:',
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error?.message ||
        'Failed to get activity'
    });
  }
});


app.get('/api/media', (req, res) => {
  try {
    return res.status(200).json({
      success: true,
      data: db.getMedia()
    });

  } catch (error) {
    console.error(
      '[API] Media error:',
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error?.message ||
        'Failed to get media'
    });
  }
});
/* ============================================================
 * DASHBOARD COMMAND BRIDGE
 * Uses the same command router as the WhatsApp bot.
 * ============================================================ */

app.post('/api/commands/execute', async (req, res) => {
  try {
    const phone =
      multiAccountService.normalizeNumber(
        req.body?.phone ||
        req.body?.number ||
        ''
      );

    const command =
      String(
        req.body?.command ||
        req.body?.text ||
        req.body?.body ||
        ''
      ).trim();

    if (!phone) {
      return res.status(400).json({
        success: false,
        error: 'Phone number is required'
      });
    }

    if (!command) {
      return res.status(400).json({
        success: false,
        error: 'Command is required'
      });
    }

    const account =
      multiAccountService.getAccount(phone);

    if (!account) {
      return res.status(404).json({
        success: false,
        error: 'Account not found'
      });
    }

    const access =
      multiAccountService.getAccountAccess(phone);

    if (!access.allowed) {
      return res.status(403).json({
        success: false,
        error: access.message,
        reason: access.reason
      });
    }

    const router =
      multiAccountWhatsApp.getCommandRouter();

    if (
      !router ||
      typeof router.execute !== 'function'
    ) {
      return res.status(503).json({
        success: false,
        error: 'Command router is not available'
      });
    }

    const context = {
      phone,
      service: multiAccountWhatsApp,
      multiAccountService,
      statusEngine,
      source: 'dashboard'
    };

    const response =
      await router.execute(
        context,
        command
      );

    return res.status(200).json({
      success: true,
      data: {
        phone,
        command,
        response:
          response === null ||
          response === undefined
            ? ''
            : String(response)
      }
    });

  } catch (error) {
    console.error(
      '[API] Dashboard command error:',
      error
    );

    return res.status(500).json({
      success: false,
      error:
        error?.message ||
        'Command execution failed'
    });
  }
});

/*
|--------------------------------------------------------------------------
| BASIC HEALTH ROUTE
|--------------------------------------------------------------------------
*/

app.get('/', (req, res) => {
  res.status(200).json({
    success: true,
    name: 'WA-AutoBot',
    status: 'online',
    service: 'backend',
    architecture: 'multi-account',
    timestamp: new Date().toISOString()
  });
});


/*
|--------------------------------------------------------------------------
| HEALTH CHECK
|--------------------------------------------------------------------------
*/

app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    status: 'healthy',
    uptimeSeconds: Math.floor(
      process.uptime()
    ),
    timestamp: new Date().toISOString()
  });
});


/*
|--------------------------------------------------------------------------
| MULTI-ACCOUNT STATUS
|--------------------------------------------------------------------------
*/

app.get('/api/accounts', (req, res) => {
  try {
    const accounts =
      multiAccountService.getAllAccounts().map(account => ({
        phone: account.phone,
        status: account.status,
        connected: account.connected === true,
        connecting: account.connecting === true,
        autoView: account.autoView === true,
        autoLike: account.autoLike === true,
        createdAt: account.createdAt || null,
        updatedAt: account.updatedAt || null
      }));

    res.status(200).json({
      success: true,
      data: accounts
    });

  } catch (error) {
    console.error(
      '[API] Failed to get accounts:',
      error
    );

    res.status(500).json({
      success: false,
      error: error?.message ||
        'Failed to get accounts'
    });
  }
});


/*
|--------------------------------------------------------------------------
| ACCOUNT STATUS
|--------------------------------------------------------------------------
*/

app.get('/api/account/:phone', (req, res) => {
  try {
    const phone =
      multiAccountService.normalizeNumber(
        req.params.phone
      );

    if (!phone) {
      return res.status(400).json({
        success: false,
        error: 'Invalid phone number'
      });
    }

    const account =
      multiAccountService.getPublicAccount(
        phone
      );

    if (!account) {
      return res.status(404).json({
        success: false,
        error: 'Account not found'
      });
    }

    return res.status(200).json({
      success: true,
      data: account
    });

  } catch (error) {
    console.error(
      '[API] Account status error:',
      error
    );

    return res.status(500).json({
      success: false,
      error: error?.message ||
        'Failed to get account'
    });
  }
});


/*
|--------------------------------------------------------------------------
| ACCOUNT STATISTICS
|--------------------------------------------------------------------------
*/

app.get('/api/stats', (req, res) => {
  try {
    const stats =
      multiAccountService.getStats();

    res.status(200).json({
      success: true,
      data: stats
    });

  } catch (error) {
    console.error(
      '[API] Stats error:',
      error
    );

    res.status(500).json({
      success: false,
      error: error?.message ||
        'Failed to get statistics'
    });
  }
});


/*
|--------------------------------------------------------------------------
| START ACCOUNT
|--------------------------------------------------------------------------
*/

app.post('/api/accounts/:phone/start', async (req, res) => {
  try {
    const phone =
      multiAccountService.normalizeNumber(
        req.params.phone
      );

    if (!phone) {
      return res.status(400).json({
        success: false,
        error: 'Invalid phone number'
      });
    }

    const account = multiAccountService.getAccount(phone);
    if (!account) {
      return res.status(404).json({
        success: false,
        error: 'Account not found. Registration is currently paused.'
      });
    }

    /*
 * --------------------------------------------------
 * CHECK TRIAL / SUBSCRIPTION
 * --------------------------------------------------
 */

const access =
  multiAccountService.getAccountAccess(
    phone
  );

if (!access.allowed) {
  return res.status(403).json({
    success: false,
    error: access.message,
    reason: access.reason
  });
}

    const result =
      await multiAccountWhatsApp.startAccount(
        phone
      );

    return res.status(200).json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error(
      '[API] Start account error:',
      error
    );

    return res.status(500).json({
      success: false,
      error: error?.message ||
        'Failed to start account'
    });
  }
});


/*
|--------------------------------------------------------------------------
| DISCONNECT ACCOUNT
|--------------------------------------------------------------------------
*/

app.post('/api/accounts/:phone/disconnect', async (req, res) => {
  try {
    const phone =
      multiAccountService.normalizeNumber(
        req.params.phone
      );

    if (!phone) {
      return res.status(400).json({
        success: false,
        error: 'Invalid phone number'
      });
    }

    if (
      typeof multiAccountWhatsApp.disconnectAccount !==
      'function'
    ) {
      return res.status(501).json({
        success: false,
        error:
          'Disconnect operation is not available'
      });
    }

    const result =
      await multiAccountWhatsApp.disconnectAccount(
        phone
      );

    return res.status(200).json({
      success: true,
      data: result
    });

  } catch (error) {
    console.error(
      '[API] Disconnect account error:',
      error
    );

    return res.status(500).json({
      success: false,
      error: error?.message ||
        'Failed to disconnect account'
    });
  }
});


/*
|--------------------------------------------------------------------------
| RESTORE ACTIVE WHATSAPP ACCOUNTS
|--------------------------------------------------------------------------
*/

async function restoreWhatsAppAccounts() {
  try {
    console.log(
      '[Startup] Restoring active WhatsApp accounts...'
    );

    const accounts =
      multiAccountService.getAllAccounts();

    if (
      !Array.isArray(accounts) ||
      accounts.length === 0
    ) {
      console.log(
        '[Startup] No saved WhatsApp accounts found.'
      );

      return {
        started: 0,
        skipped: 0
      };
    }

    let started = 0;
    let skipped = 0;

    for (const account of accounts) {
      const phone =
        multiAccountService.normalizeNumber(
          account.phone
        );

      if (!phone) {
        skipped++;
        continue;
      }

      try {
        const access =
          multiAccountService.getAccountAccess(
            phone
          );

        if (!access.allowed) {
          console.log(
            `[Startup] Skipping ${phone}: ${access.reason}`
          );

          skipped++;
          continue;
        }

        console.log(
          `[Startup] Starting WhatsApp account: ${phone}`
        );

        await multiAccountWhatsApp.startAccount(
          phone
        );

        started++;

        console.log(
          `[Startup] WhatsApp account started: ${phone}`
        );

      } catch (error) {
        skipped++;

        console.error(
          `[Startup] Failed restoring account ${phone}:`,
          error?.stack ||
          error?.message ||
          error
        );
      }
    }

    console.log(
      `[Startup] Account restoration complete. Started: ${started}, Skipped: ${skipped}`
    );

    return {
      started,
      skipped
    };

  } catch (error) {
    console.error(
      '[Startup] Account restoration failed:',
      error?.stack ||
      error?.message ||
      error
    );

    return {
      started: 0,
      skipped: 0,
      error:
        error?.message ||
        'Unknown error'
    };
  }
}


/*
|--------------------------------------------------------------------------
| START HTTP SERVER
|--------------------------------------------------------------------------
|
| THIS IS THE CRITICAL FIX.
|
| The hosting platform assigns SERVER_PORT (PORT remains a fallback).
|--------------------------------------------------------------------------
*/

const PORT =
  Number(process.env.SERVER_PORT || process.env.PORT) || 3000;

const HOST =
  '0.0.0.0';

const server =
  app.listen(
    PORT,
    HOST,
    () => {
      console.log(
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'
      );

      console.log(
        '🚀 WA-AutoBot backend is ONLINE'
      );

      console.log(
        `🌐 Listening on ${HOST}:${PORT}`
      );

      console.log(
        `📡 Environment: ${
          process.env.NODE_ENV ||
          'production'
        }`
      );

      console.log(
        '🏗️ Architecture: Multi-account'
      );

      console.log(
        '━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━'
      );

      // Start the isolated scheduler after the HTTP service is listening.
      taskScheduler.start(phone => multiAccountWhatsApp.getClient(phone));
      statusGrowthEngine.start(phone => multiAccountWhatsApp.getSocket(phone));

      /*
       * IMPORTANT:
       * Start WhatsApp restoration ONLY
       * after the HTTP server is listening.
       */
      if (String(process.env.RESTORE_WHATSAPP_ON_START || '').toLowerCase() !== 'false') {
        console.log(
          '[Startup] Automatic WhatsApp account restoration is enabled.'
        );
        setImmediate(() => {
          restoreWhatsAppAccounts()
            .then(result => {
              console.log(
                '[Startup] WhatsApp restoration finished:',
                result
              );
            })
            .catch(error => {
              console.error(
                '[Startup] WhatsApp restoration crashed:',
                error?.stack ||
                error?.message ||
                error
              );
            });
        });
      } else {
        console.log(
          '[Startup] Automatic WhatsApp account restoration is disabled by RESTORE_WHATSAPP_ON_START=false.'
        );
      }
    }
  );


/*
|--------------------------------------------------------------------------
| SERVER ERROR HANDLING
|--------------------------------------------------------------------------
*/

server.on('error', error => {
  console.error(
    '[Server] HTTP server error:',
    error
  );

  /*
   * Do not silently ignore the error.
   * But do not allow a WhatsApp error to
   * reach this handler either.
   */
});


/*
|--------------------------------------------------------------------------
| GRACEFUL SHUTDOWN
|--------------------------------------------------------------------------
*/

async function shutdown(signal) {
  console.log(
    `[Shutdown] Received ${signal}. Shutting down...`
  );

  try {
    taskScheduler.stop();
    statusGrowthEngine.stop();
    if (
      typeof multiAccountWhatsApp.shutdown ===
      'function'
    ) {
      await multiAccountWhatsApp.shutdown();
    } else if (
      typeof multiAccountWhatsApp.disconnectAll ===
      'function'
    ) {
      await multiAccountWhatsApp.disconnectAll();
    }
  } catch (error) {
    console.error(
      '[Shutdown] WhatsApp shutdown error:',
      error
    );
  }

  server.close(() => {
    console.log(
      '[Shutdown] HTTP server closed.'
    );

    process.exit(0);
  });

  /*
   * Safety timeout.
   */
  setTimeout(() => {
    console.error(
      '[Shutdown] Forced shutdown.'
    );

    process.exit(1);
  }, 10000).unref();
}


process.on(
  'SIGTERM',
  () => shutdown('SIGTERM')
);

process.on(
  'SIGINT',
  () => shutdown('SIGINT')
);


/*
|--------------------------------------------------------------------------
| UNHANDLED ERROR PROTECTION
|--------------------------------------------------------------------------
*/

process.on(
  'unhandledRejection',
  error => {
    console.error(
      '[Process] Unhandled promise rejection:',
      error
    );

    /*
     * IMPORTANT:
     * Do NOT call process.exit().
     *
     * Render must keep the HTTP server alive.
     */
  }
);

process.on(
  'uncaughtException',
  error => {
    console.error(
      '[Process] Uncaught exception:',
      error
    );

    /*
     * Do not intentionally terminate the process here.
     * The server should remain available whenever possible.
     */
  }
);


/*
|--------------------------------------------------------------------------
| PUBLIC API
|--------------------------------------------------------------------------
*/

module.exports = {
  app,
  server,
  restoreWhatsAppAccounts
};
