const fakes = require('./switch-providers.cjs');
module.exports = fakes.NextAuth;
module.exports.default = fakes.NextAuth;
module.exports.getServerSession = fakes.getServerSession;
