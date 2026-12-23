require('dotenv').config();
const mongoose = require('mongoose');
const { createApp } = require('./app');

let isConnected = false;

mongoose.connect(process.env.MONGO_URI, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => {
  isConnected = true;
  console.log('✅ Successfully connected and pinged MongoDB');
})
.catch((error) => {
  console.error('❌ MongoDB connection error:', error);
});

const app = createApp({ isDbConnected: () => isConnected });

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
