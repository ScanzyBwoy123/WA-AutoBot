'use strict';

const groupWarningService = require('../backend/services/groupWarningService');

module.exports = {
  name: 'warnings',
  description: 'Show a group member warning history',
  async execute(context, args = []) {
    try {
      return await groupWarningService.warnings(context, args);
    } catch (error) {
      return `❌ Warnings lookup failed: ${error?.message || 'Unknown error'}`;
    }
  }
};
