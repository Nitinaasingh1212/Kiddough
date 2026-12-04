const defaultBillModel = require('../models/billModel');

function createDashboardController({ billModel = defaultBillModel } = {}) {
  async function getStats(_req, res, next) {
    try {
      const stats = await billModel.getDashboardStats();
      res.json({ ok: true, stats });
    } catch (err) {
      next(err);
    }
  }

  async function getActivity(req, res, next) {
    try {
      const activity = await billModel.getRecentActivity(req.query.limit);
      res.json({ ok: true, ...activity });
    } catch (err) {
      next(err);
    }
  }

  async function getAnalytics(_req, res, next) {
    try {
      const analytics = await billModel.getAnalyticsData();
      res.json({ ok: true, analytics });
    } catch (err) {
      next(err);
    }
  }

  return {
    getStats,
    getActivity,
    getAnalytics,
  };
}

module.exports = {
  createDashboardController,
};
