// models/User.js
const mongoose = require('mongoose');


const userSchema = new mongoose.Schema({
  email: String,
  password: String,
  sharedLists: [{ type: mongoose.Schema.Types.ObjectId, ref: 'List' }]
});

// Never send the password hash to a client, wherever the user is returned or populated.
userSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.password;
    return ret;
  }
});

const User = mongoose.model('User', userSchema);
module.exports = User;
