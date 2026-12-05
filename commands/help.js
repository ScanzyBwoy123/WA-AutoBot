'use strict';
module.exports = {
  name: 'help',
  category: 'General',
  description: 'Show all available commands',
  async execute() {
    return (
      '📖 WA-AutoBot Help\n\n' +
      '🤖 General Commands\n' +
      '.menu - Show the main menu\n' +
      '.help - Show this help message\n' +
      '.about - About the bot\n' +
      '.owner - Show bot owner\n' +
      '.ping - Check bot response\n' +
      '.status - Show bot status\n' +
      '.support - Contact support\n\n' +
      '🛡️ *Group Commands*\n' +
      '.poll "Question" "Option 1" "Option 2" - Create a group poll\n' +
      '.warn @member reason - Issue a member warning\n' +
      '.warnings @member - View warning history\n' +
      '.resetwarn @member - Clear warning history\n\n' +
      '⚙️ *Automation*\n' +
      '.autoview on - Automatically view statuses\n' +
      '.autoview off - Stop automatic status viewing\n' +
      '.autolike on - Automatically react to statuses\n' +
      '.autolike off - Stop automatic reactions\n\n' +
      '🧠 *AI & Productivity*\n' +
      '.translate <language> <text> - Translate text\n' +
      '.tr <language> <text> - Translation shortcut\n' +
      '.ask <question> - Ask the AI assistant with recent chat context\n' +
      '.ai <question> - AI assistant shortcut\n' +
      '.askreset - Clear your recent AI conversation context\n' +
      '.memories - View your saved long-term memories\n' +
      '.forget <ID> - Delete one saved memory\n' +
      '.forgetall - Delete all your saved memories\n' +
      '.memoryoff - Stop automatic memory saving\n' +
      '.memoryon - Resume automatic memory saving\n\n' +
      '🎵 *Media*\n' +
      '.play <song> - Play/download a song\n' +
      '.song <song> - Search for a song\n' +
      '.video <query> - Search for a video\n' +
      '.vv - Privately forward quoted ordinary media to your own inbox (view-once media is protected)\n\n' +
      '🔐 *Other*\n' +
      '.antidelete - Anti-delete settings\n' +
      '.settings - Bot settings\n\n' +
      '💡 Type *.menu* for the main command menu.'
    );
  }
};
