const deploymentConfig = {
  appName: 'WA-AutoBot',

  version: '1.0.0',

  deployment: {
    platform: 'Bot-Hosting.net (planned)',
    status: 'requires-configuration-and-testing'
  },

  pairing: {
    enabled: false,
    method: 'phone',
    showPairingCode: false
  },

  features: {
    autoViewStatus: true,
    autoLikeStatus: true,
    antiDelete: true,
    adminProtection: false,
    apiAuthentication: true,
    browserValidated: false
  },

  bot: {
    name: 'WA-AutoBot',
    prefix: '.'
  }
};

export default deploymentConfig;
