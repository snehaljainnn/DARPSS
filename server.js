const express = require('express');
const mysql = require('mysql2');
const cors = require('cors');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

// MySQL Database Connection setup
const db = mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
});

db.connect((err) => {
    if (err) {
        console.error('Database connection failed: ' + err.stack);
        return;
    }
    console.log('Connected to MySQL Database.');
});

// Test Route to check if server is running
app.get('/', (req, res) => {
    res.send('DARPSS Backend is running!');
});


// DARPSS INTERSECT LOGIC (For Evaluation)

app.post('/api/check-availability', (req, res) => {
    const { batch_id, faculty_id, booking_date, start_time, end_time } = req.body;

    if (!booking_date || !start_time || !end_time) {
        return res.status(400).json({ error: 'Please fill date and time first!' });
    }

    const dateObj = new Date(booking_date);
    const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const day_of_week = days[dateObj.getDay()];

    // Advanced Query with JOINs to fetch exactly WHO is busy
    const checkQuery = `
        SELECT ms.start_time, ms.end_time, u.name AS faculty_name, b.branch, b.semester, b.section
        FROM Master_Schedule ms
        LEFT JOIN Users u ON ms.faculty_id = u.user_id
        LEFT JOIN Batches b ON ms.batch_id = b.batch_id
        WHERE ms.day_of_week = ? 
        AND (ms.batch_id = ? OR ms.faculty_id = ?)
        AND (ms.start_time < ? AND ms.end_time > ?)
        LIMIT 1
    `;

    db.query(checkQuery, [day_of_week, batch_id, faculty_id, end_time, start_time], (err, results) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Database query failed' });
        }

        if (results.length > 0) {
            const clash = results[0];
            // Detailed Clash Message
            res.status(200).json({ 
                isFree: false, 
                message: `Clash! ${clash.faculty_name} is busy with ${clash.branch} Sem ${clash.semester} (${clash.start_time} to ${clash.end_time})` 
            });
        } else {
            res.status(200).json({ 
                isFree: true, 
                message: 'Slot is free. You can Book now.' 
            });
        }
    });
});

// API Endpoint to Create a New Booking (Pendency Slot)
app.post('/api/bookings', (req, res) => {
    const { faculty_id, batch_id, room_id, booking_date, start_time, end_time, created_by } = req.body;
    
    // Calculate expiration time (2 hours from now for the Zomato style logic)
    const expires_at = new Date(new Date().getTime() + 2 * 60 * 60 * 1000); 

    const query = `
        INSERT INTO Bookings 
        (faculty_id, batch_id, room_id, booking_date, start_time, end_time, expires_at, created_by) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `;

    db.query(query, [faculty_id, batch_id, room_id, booking_date, start_time, end_time, expires_at, created_by], (err, result) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Failed to create booking' });
        }
        res.status(201).json({ message: 'Booking requested successfully!', bookingId: result.insertId });
    });
});

// AUTHENTICATION & REGISTRATION APIs


// 1. Register API
// 1. Register API (UPDATED for School/Degree/Sem)
app.post('/api/register', (req, res) => {
    const { name, role, password, school, degree, semester } = req.body;
    db.query('SELECT * FROM Users WHERE name = ? AND role = ?', [name, role], (err, results) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (results.length > 0) return res.status(400).json({ error: 'User already exists!' });

        const query = 'INSERT INTO Users (name, role, password_hash, dept_id, is_approved, school, degree, semester) VALUES (?, ?, ?, 1, FALSE, ?, ?, ?)';
        db.query(query, [name, role, password, school || null, degree || null, semester || null], (err, result) => {
            if (err) return res.status(500).json({ error: 'Registration failed' });
            res.status(201).json({ message: 'Registration successful! Wait for Admin approval.' });
        });
    });
});
// 2. Login API
app.post('/api/login', (req, res) => {
    const { name, role, password } = req.body;
    db.query('SELECT * FROM Users WHERE name = ? AND role = ?', [name, role], (err, results) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        if (results.length === 0) return res.status(404).json({ error: 'User not found. Please register first.' });
        
        const user = results[0];
        if (user.password_hash !== password) return res.status(401).json({ error: 'Incorrect Password!' });
        if (user.is_approved === 0) return res.status(403).json({ error: 'Account pending Admin approval!' });

        // User ki degree, semester aur school bhi bhej rahe hain
        res.status(200).json({ message: 'Login successful', user: { id: user.user_id, name: user.name, role: user.role, degree: user.degree, semester: user.semester, school: user.school } });
    });
});


//ADMIN DASHBOARD APIs


// 1. Get all Unapproved Users
app.get('/api/admin/pending-users', (req, res) => {
    // Ab Admin ko user ki poori details dikhengi
    db.query('SELECT user_id, name, role, degree, semester, school FROM Users WHERE is_approved = FALSE', (err, results) => {
        if (err) return res.status(500).json({ error: 'Database error' });
        res.status(200).json(results);
    });
});

// 2. Approve User
app.post('/api/admin/approve-user', (req, res) => {
    const { user_id } = req.body;
    db.query('UPDATE Users SET is_approved = TRUE WHERE user_id = ?', [user_id], (err, result) => {
        if (err) return res.status(500).json({ error: 'Approval failed' });
        res.status(200).json({ message: 'User Approved Successfully!' });
    });
});
app.post('/api/admin/decline-user', (req, res) => {
    const { user_id } = req.body;
    db.query('DELETE FROM Users WHERE user_id = ?', [user_id], (err, result) => {
        if (err) return res.status(500).json({ error: 'Decline failed' });
        res.status(200).json({ message: 'User Request Declined & Removed!' });
    });
});

// API Endpoint to Fetch All Bookings (For Dashboard)
app.get('/api/bookings', (req, res) => {
    const query = 'SELECT * FROM Bookings ORDER BY created_at DESC';
    db.query(query, (err, results) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Failed to fetch bookings' });
        }
        res.status(200).json(results);
    });
});

// FACULTY DASHBOARD APIs


// 1. Get Pending Requests for a specific Faculty
app.get('/api/requests/:faculty_id', (req, res) => {
    const faculty_id = req.params.faculty_id;
    const query = `
        SELECT b.booking_id, b.booking_date, b.start_time, b.end_time, b.request_status, b.expires_at, bat.branch, bat.semester, r.room_no
        FROM Bookings b
        JOIN Batches bat ON b.batch_id = bat.batch_id
        JOIN Rooms r ON b.room_id = r.room_id
        WHERE b.faculty_id = ? AND b.request_status = 'Pending'
    `;
    db.query(query, [faculty_id], (err, results) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Failed to fetch requests' });
        }
        res.status(200).json(results);
    });
});

// 2. Approve or Reject a Request
app.post('/api/requests/action', (req, res) => {
    const { booking_id, action_status } = req.body; // 'Accepted' or 'Rejected'
    
    const query = 'UPDATE Bookings SET request_status = ? WHERE booking_id = ?';
    db.query(query, [action_status, booking_id], (err, result) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Failed to update status' });
        }
        res.status(200).json({ message: `Request successfully ${action_status}` });
    });
});
// 
//CR DASHBOARD APIs
// Get booking history for a specific CR

// CR DASHBOARD APIs (Shared Batch History)
// 
app.get('/api/batch-bookings/:batch_id', (req, res) => {
    const batch_id = req.params.batch_id;
    // JOIN lagaya hai taaki Faculty ke saath-saath CR ka naam (booked_by) bhi aa jaye
    const query = `
        SELECT b.booking_id, b.booking_date, b.start_time, b.end_time, b.request_status, 
               u.name as faculty_name, r.room_no, cr.name as booked_by
        FROM Bookings b
        JOIN Users u ON b.faculty_id = u.user_id
        JOIN Rooms r ON b.room_id = r.room_id
        JOIN Users cr ON b.created_by = cr.user_id
        WHERE b.batch_id = ?
        ORDER BY b.created_at DESC
    `;
    db.query(query, [batch_id], (err, results) => {
        if (err) return res.status(500).json({ error: 'Failed to fetch history' });
        res.status(200).json(results);
    });
});

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});