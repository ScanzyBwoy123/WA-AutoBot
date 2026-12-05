const fs = require('fs');
const path = require('path');

class Database {
  constructor() {
    this.settings = {
      prefix: '.',
      ownerNumber: process.env.OWNER_NUMBER || '',
      botName: 'WA-AutoBot v1.0',
      autoView: true,
      autoLike: true,
      antiDelete: true,
      mediaStorageLimit: '10 GB'
    };

    this.stats = {
      status: 'Disconnected',
      uptimeSeconds: 0,
      messagesProcessed: 0,
      commandsExecuted: 0,
      commandsSucceeded: 0,
      commandsFailed: 0,
      mediaSaved: 0,
      latency: '0ms'
    };

    this.activities = [];
    this.media = [];

    this.startedAt = null;
    this.settingsFile = path.join(
      process.env.WA_DATA_DIR || process.cwd(),
      'settings.json'
    );
    this.loadSettings();
  }

  loadSettings() {
    try {
      const directory = path.dirname(this.settingsFile);
      fs.mkdirSync(directory, { recursive: true });
      if (!fs.existsSync(this.settingsFile)) return;
      const saved = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
        this.settings = { ...this.settings, ...saved };
      }
    } catch (error) {
      console.error('[Database] Settings load failed:', error.message);
    }
  }

  saveSettings() {
    try {
      const directory = path.dirname(this.settingsFile);
      fs.mkdirSync(directory, { recursive: true });
      const temporary = this.settingsFile + '.tmp';
      const persisted = { ...this.settings };
      delete persisted.ownerNumber;
      fs.writeFileSync(temporary, JSON.stringify(persisted, null, 2), { mode: 0o600 });
      fs.renameSync(temporary, this.settingsFile);
    } catch (error) {
      console.error('[Database] Settings save failed:', error.message);
      throw error;
    }
  }

  getSettings() {
    const settings = { ...this.settings };
    delete settings.ownerNumber;
    return settings;
  }

  updateSettings(newSettings = {}) {
    const safeSettings = { ...newSettings };
    delete safeSettings.ownerNumber;
    this.settings = {
      ...this.settings,
      ...safeSettings,
      ownerNumber: process.env.OWNER_NUMBER || ''
    };
    this.saveSettings();
    return this.getSettings();
  }

  getStats() {
    if (this.startedAt) {
      this.stats.uptimeSeconds = Math.floor(
        (Date.now() - this.startedAt) / 1000
      );
    }

    return this.stats;
  }

  setBotStatus(status) {
    this.stats.status = status;

    if (status === 'Connected') {
      if (!this.startedAt) {
        this.startedAt = Date.now();
      }
    } else {
      this.startedAt = null;
      this.stats.uptimeSeconds = 0;
    }
  }

  incrementMessages(count = 1) {
    const amount = Math.max(0, Math.floor(Number(count) || 0));
    this.stats.messagesProcessed += amount;
    return this.stats.messagesProcessed;
  }

  incrementCommands() {
    this.stats.commandsExecuted += 1;
    return this.stats.commandsExecuted;
  }

  incrementCommandSuccess() {
    this.stats.commandsSucceeded += 1;
    return this.stats.commandsSucceeded;
  }

  incrementCommandFailure() {
    this.stats.commandsFailed += 1;
    return this.stats.commandsFailed;
  }

  incrementMedia() {
    this.stats.mediaSaved += 1;
  }

  getActivities() {
    return this.activities;
  }

  logActivity(text, status = 'info') {
    this.activities.unshift({
      id: Date.now(),
      text,
      time: 'Just now',
      status
    });

    if (this.activities.length > 50) {
      this.activities.pop();
    }
  }

  getMedia() {
    return this.media;
  }
}

module.exports = new Database();
