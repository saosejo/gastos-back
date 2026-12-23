// routes/userRoutes.js
const express = require('express');
const bcrypt = require('bcryptjs');
const User = require('../models/user');
const { authMiddleware, signToken }  = require('../service/authMiddleware');

const router = express.Router();

const isNonEmptyString = (value) => typeof value === 'string' && value.trim() !== '';

// Credentials must be plain strings. An object such as { "$ne": null } would
// otherwise be treated by MongoDB as a query operator.
const hasCredentials = ({ email, password } = {}) =>
  isNonEmptyString(email) && isNonEmptyString(password);

// Login API
router.post('/login', async (req, res) => {
  try {
    if (!hasCredentials(req.body)) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }
    const { email, password } = req.body;

    const user = await User.findOne({ email });
    // Accounts created with Google have no password and cannot use this login.
    if (!user || !user.password) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    debugger; // TEMPORARY breakpoint: the password is checked on the next line. Remove before committing.
    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    // Create JWT Token
    const token = signToken(user);
    res.json({ token, message: 'Login successful', user });
  } catch (error) {
    console.error('Error logging in:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

router.post('/register', async (req, res) => {
  try {
    if (!hasCredentials(req.body)) {
      return res.status(400).json({ message: 'Email and password are required' });
    }
    const { email, password } = req.body;

    // Check if the user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'User already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    const newUser = new User({ email, password: hashedPassword });
    await newUser.save();
    res.status(201).json({ message: 'User created successfully', user: newUser });
  } catch (error) {
    console.error('Error creating user:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// Check Auth API
router.get('/auth/me', authMiddleware, async (req, res) => {
  try {
    const userId = req.user; // Extracted from authMiddleware
    const user = await User.findById(userId);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json(user);
  } catch (error) {
    console.error('Auth check error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

module.exports = router;
