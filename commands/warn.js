'use strict';

const groupWarningService = require('../backend/services/groupWarningService');

module.exports = {
  name: 'warn',
  description: 'Issue a persistent warning to a group member',
  async execute(context, args = []) {
    try {
      return await groupWarningService.warn(context, args);
    } catch (error) {
      return `❌ Warn failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
