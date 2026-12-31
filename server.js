require('dotenv').config();
const { createApp } = require('./app');
const { createDbConnection } = require('./service/dbConnection');

const db = createDbConnection({ uri: process.env.MONGO_URI });

const app = createApp({ connectDb: db.connect, isDbConnected: db.isConnected });

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
