import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  fetchBuildingFootprints,
  fetchNasaPowerSolarResource,
  geocodeSearch,
  reverseGeocode,
} from '../services/geospatialService.js';

export const geoRouter = Router();
geoRouter.use(requireAuth);

geoRouter.get('/solar-resource', async (req, res, next) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid numeric lat and lng query params required.' });
      return;
    }
    const resource = await fetchNasaPowerSolarResource(lat, lng);
    res.json({ solarResource: resource });
  } catch (err) {
    next(err);
  }
});

geoRouter.get('/search', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    if (!q.trim()) {
      res.status(400).json({ error: 'Search query "q" is required.' });
      return;
    }
    const result = await geocodeSearch(q);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

geoRouter.get('/reverse', async (req, res, next) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid numeric lat and lng query params required.' });
      return;
    }
    const location = await reverseGeocode(lat, lng);
    res.json({ location });
  } catch (err) {
    next(err);
  }
});

geoRouter.get('/footprints', async (req, res, next) => {
  try {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const radius = Number(req.query.radius || 250);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      res.status(400).json({ error: 'Valid numeric lat and lng query params required.' });
      return;
    }
    const data = await fetchBuildingFootprints(lat, lng, radius);
    res.json(data);
  } catch (err) {
    next(err);
  }
});
