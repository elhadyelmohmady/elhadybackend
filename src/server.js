import dotenv from 'dotenv';
import './config/initMongoose.js';
import app from './app.js';
import connectDB from './config/db.js';
import { startGiftOfferScheduler } from './services/giftOfferService.js';

// Load env variables
dotenv.config();

// Connect to Database
connectDB();

const PORT = process.env.PORT || 5000;

const server = app.listen(PORT, () => {
    console.log(`Server running in ${process.env.NODE_ENV} mode on port ${PORT}`);
});

// Announce gift offers when they start (scheduled ones included)
startGiftOfferScheduler();

// Handle unhandled promise rejections
process.on('unhandledRejection', (err, promise) => {
    console.log(`Error: ${err.message}`);
    // Close server & exit process
    server.close(() => process.exit(1));
});
