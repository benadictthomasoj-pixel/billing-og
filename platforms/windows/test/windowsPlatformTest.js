/**
 * Wrapper forwarding to centralized test/windowsPlatformTest.js
 */
module.exports = require('../../../test/windowsPlatformTest');
if (require.main === module) {
  module.exports.runTests();
}

