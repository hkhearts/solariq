import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCommercialSolar,
  calculatePmSuryaGharSubsidy,
  calculateResidentialSolar,
  calculateSatelliteSolar,
  computeGeodesicAreaSqm,
  estimateLongestEdgeAzimuth,
  scoreBuildingSuitability,
  sqftToSqm,
  sqmToSqft,
} from '../shared/solarEngine.js';

describe('Solariq Shared Solar Engine', () => {
  it('converts sq.ft and m² accurately', () => {
    const sqm = sqftToSqm(1000);
    assert.ok(Math.abs(sqm - 92.9) < 0.1);
    const sqft = sqmToSqft(100);
    assert.ok(Math.abs(sqft - 1076.39) < 0.1);
  });

  it('enforces PM Surya Ghar subsidy guardrails unless confirmed', () => {
    const unconfirmed = calculatePmSuryaGharSubsidy({
      systemSizeKw: 3,
      stateTopUpInr: 30000,
      isResidential: true,
      isGridConnected: true,
      eligibilityConfirmed: false,
    });
    assert.equal(unconfirmed.applied, false);
    assert.equal(unconfirmed.totalSubsidyInr, 0);

    const confirmed = calculatePmSuryaGharSubsidy({
      systemSizeKw: 3,
      stateTopUpInr: 30000,
      isResidential: true,
      isGridConnected: true,
      eligibilityConfirmed: true,
    });
    assert.equal(confirmed.applied, true);
    assert.equal(confirmed.centralSubsidyInr, 78000);
    assert.equal(confirmed.stateTopUpInr, 30000);
    assert.equal(confirmed.totalSubsidyInr, 108000);
  });

  it('computes 20-year residential projection with O&M, degradation, and break-even year', () => {
    const res = calculateResidentialSolar({
      customerName: 'Test Homeowner',
      email: 'home@test.in',
      propertyType: 'independent-house',
      connectionType: 'single-phase',
      discomKey: 'karnataka-bescom',
      monthlyBillInr: 4500,
      monthlyUnitsKwh: 573,
      rooftopAreaSqm: 80,
      usableRooftopAreaSqm: 60,
      roofType: 'rcc',
      shadingCondition: 'none',
      isGridConnected: true,
      subsidyEligibilityConfirmed: true,
      projectionYears: 20,
    });

    assert.equal(res.projections.length, 20);
    assert.ok(res.recommendedSystemSizeKw >= 3);
    assert.equal(res.subsidy.centralSubsidyInr, 78000);
    assert.ok(res.year1NetSavingsInr > 0);
    assert.ok(res.projections[19].generationKwh < res.projections[0].generationKwh);
    assert.ok(res.projections[19].tariffPerKwh > res.projections[0].tariffPerKwh);
    assert.ok(res.breakEvenYear !== null && res.breakEvenYear <= 6);
    assert.ok(res.irrPct !== null && res.irrPct > 15);
  });

  it('computes commercial combined rooftop + open space with BESS and 40% AD tax shield', () => {
    const res = calculateCommercialSolar({
      companyName: 'Test Manufacturing Pvt Ltd',
      contactPerson: 'Aditi',
      email: 'aditi@test.in',
      industry: 'Manufacturing',
      propertyType: 'Factory',
      facilityType: 'Plant',
      discomKey: 'maharashtra-msedcl',
      consumerCategory: 'commercial-ht',
      monthlyConsumptionKwh: 15000,
      peakDemandKva: 120,
      boqItems: [
        { id: '1', itemName: 'Chiller', category: 'electrical_load', powerRatingKw: 50, quantity: 1 },
        { id: '2', itemName: 'Na-ion BESS', category: 'battery_storage', powerRatingKw: 40, energyCapacityKwh: 80, quantity: 1 },
      ],
      spaceMode: 'combined',
      rooftopTotalAreaSqm: 600,
      rooftopUsableAreaSqm: 500,
      rooftopType: 'metal-peb',
      rooftopShadingPct: 5,
      openSpaceTotalAreaSqm: 400,
      openSpaceUsableAreaSqm: 320,
      openSpaceShadingPct: 5,
      includeBatteryStorage: true,
      applyAcceleratedDepreciation: true,
      projectionYears: 20,
    });

    assert.ok(res.rooftopSummary && res.rooftopSummary.allocatedCapacityKw > 0);
    assert.ok(res.openSpaceSummary && res.openSpaceSummary.allocatedCapacityKw > 0);
    assert.equal(res.batteryStorageKwh, 80);
    assert.equal(res.batteryPowerKw, 40);
    assert.ok(res.acceleratedDepreciationShieldInr > 0);
    assert.equal(res.projections.length, 20);
  });

  it('computes geodesic area and satellite solar suitability accurately', () => {
    // Approx 100m x 100m square near equator (~10,000 m²)
    const square: [number, number][] = [
      [12.9716, 77.5946],
      [12.9716, 77.59552],
      [12.9725, 77.59552],
      [12.9725, 77.5946],
    ];
    const area = computeGeodesicAreaSqm(square);
    assert.ok(area > 8500 && area < 11500, `Unexpected geodesic area: ${area}`);

    const sat = calculateSatelliteSolar({
      polygons: [
        {
          id: 'p1',
          label: 'Factory Roof',
          zoneType: 'rooftop',
          source: 'user_drawn',
          areaSqm: 1000,
          perimeterM: 140,
          coordinates: square,
        },
      ],
      spaceMode: 'rooftop',
    });
    assert.equal(sat.usableAreaSqm, 720);
    assert.equal(sat.estimatedCapacityKw, 160);
    assert.ok(sat.estimatedAnnualGenKwh > 200000);
  });

  it('scores building suitability, azimuth, LCOE, and 3-scenario bands', () => {
    const az = estimateLongestEdgeAzimuth([
      [12.9716, 77.5946],
      [12.9716, 77.5956],
      [12.972, 77.5956],
      [12.972, 77.5946],
    ]);
    assert.ok(az >= 0 && az < 360);

    const score = scoreBuildingSuitability({
      areaSqm: 850,
      classification: 'industrial',
      peakSunHoursDaily: 5.4,
      heightMeters: 8,
    });
    assert.equal(score.suitabilityClass, 'high');
    assert.ok(score.suitabilityScore >= 0.7);

    const res = calculateResidentialSolar({
      customerName: 'LCOE Test',
      email: 'lcoe@test.in',
      propertyType: 'independent-house',
      connectionType: 'single-phase',
      discomKey: 'karnataka-bescom',
      monthlyBillInr: 4500,
      monthlyUnitsKwh: 573,
      rooftopAreaSqm: 80,
      usableRooftopAreaSqm: 60,
      roofType: 'rcc',
      shadingCondition: 'none',
    });
    assert.ok(res.lcoeInrPerKwh > 1 && res.lcoeInrPerKwh < 8);
    assert.ok(res.discountedPaybackYears !== null && res.discountedPaybackYears > 0);
    assert.equal(res.scenarios.length, 3);
  });
});
