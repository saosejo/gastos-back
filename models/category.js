// models/Categories.js
const mongoose = require('mongoose');


const categorySchema = new mongoose.Schema({
  name: String,
  budget: Number,
  // Set when the category is removed but earlier expenses still use it.
  removedFrom: Date
});

const Category = mongoose.model('Category', categorySchema);
module.exports = Category;