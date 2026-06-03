"use strict";
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const Notification = require('../models/notification.model');
const PickupRequest = require('../models/pickupRequest.model');

// POST /api/notifications - create a notification (driver or admin)
router.post('/', async (req, res) => {
  try {
    const actorId = req?.user?.id;
    if (!actorId) return res.status(401).json({ success:false, message: 'Invalid session' });

    const actorType = String(req.user?.userType || '').toLowerCase();
    if (!['driver','admin'].includes(actorType)) {
      return res.status(403).json({ success:false, message: 'Only drivers or admins can send notifications' });
    }

    let { recipientId, pickupRequestId, type, title, message, metadata } = req.body || {};

    if (!message && !title) {
      return res.status(400).json({ success:false, message: 'title or message is required' });
    }

    if (pickupRequestId) {
      if (!mongoose.Types.ObjectId.isValid(pickupRequestId)) {
        return res.status(400).json({ success:false, message: 'Invalid pickupRequestId' });
      }
      const request = await PickupRequest.findById(pickupRequestId);
      if (!request) return res.status(404).json({ success:false, message: 'Pickup request not found' });
      recipientId = request.passengerId;
    }

    if (!recipientId || !mongoose.Types.ObjectId.isValid(String(recipientId))) {
      return res.status(400).json({ success:false, message: 'Valid recipientId or pickupRequestId is required' });
    }

    const doc = new Notification({
      recipientId,
      driverId: actorType === 'driver' ? actorId : null,
      pickupRequestId: pickupRequestId || null,
      type: type || 'info',
      title: title || (type === 'delay' ? 'Bus Delayed' : type === 'arrival'? 'Bus Arrived': 'Notice'),
      message: message || '',
      metadata: metadata || {},
    });
    await doc.save();
    res.json({ success: true, notification: doc });
  } catch (error) {
    console.error('Notification create error:', error);
    res.status(500).json({ success:false, message: error.message || 'Failed to create notification' });
  }
});

// GET /api/notifications/passenger - get notifications for current passenger
router.get('/passenger', async (req, res) => {
  try {
    const passengerId = req?.user?.id;
    if (!passengerId || !mongoose.Types.ObjectId.isValid(passengerId)) {
      return res.status(401).json({ success:false, message: 'Invalid passenger session' });
    }
    const notifications = await Notification.find({ recipientId: passengerId }).sort({ createdAt: -1 }).limit(100);
    res.json({ success:true, count: notifications.length, notifications });
  } catch (error) {
    res.status(500).json({ success:false, message: error.message || 'Failed to fetch notifications' });
  }
});

// PATCH /api/notifications/:id/read - mark as read
router.patch('/:id/read', async (req, res) => {
  try {
    const id = req.params.id;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success:false, message: 'Invalid notification id' });
    }
    const updated = await Notification.findByIdAndUpdate(id, { isRead: true }, { new: true });
    if (!updated) return res.status(404).json({ success:false, message: 'Notification not found' });
    res.json({ success:true, notification: updated });
  } catch (error) {
    res.status(500).json({ success:false, message: error.message || 'Failed to mark read' });
  }
});

module.exports = router;
