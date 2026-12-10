/* Sample data taken from your inventory sheet on 1 Dec 2026. Replace with your API (see js/api.js). */
window.SAMPLE_DATA = {
 "asOf": "2026-12-01",
 "sources": [
  {
   "id": "amazon",
   "name": "Amazon report",
   "updated": "2026-11-27",
   "note": "FBA inventory report, uploaded file"
  },
  {
   "id": "lucknow",
   "name": "Lucknow stock",
   "updated": "2026-12-01",
   "note": "Warehouse count"
  },
  {
   "id": "other",
   "name": "Other sales",
   "updated": "2026-11-30",
   "note": "Daily open sale, non-Amazon channels"
  }
 ],
 "rules": {
  "stockSafetyCut": 0.1,
  "salesBuffer": 0.1,
  "horizonMonths": 6
 },
 "stages": {
  "China": [
   "PI confirmed",
   "1st request letter",
   "Advance paid",
   "Goods ready",
   "2nd request letter",
   "Balance paid",
   "Booked",
   "Sailed",
   "At Indian port",
   "At ICD PPG",
   "In Lucknow"
  ],
  "India": [
   "Order placed",
   "Dispatched",
   "In Lucknow"
  ]
 },
 "suppliers": [
  {
   "id": "jenny",
   "name": "Jenny (Jiacheng)",
   "makes": "NBR edge and corner guards, locks",
   "origin": "China",
   "leadMonths": 4,
   "targetMonths": 4.4,
   "nextOrderNo": 26
  },
  {
   "id": "sarah",
   "name": "Sarah (Xiuyuan)",
   "makes": "Bed rails and rods",
   "origin": "China",
   "leadMonths": 4,
   "targetMonths": 4.4,
   "nextOrderNo": 34
  },
  {
   "id": "may",
   "name": "May (Jinglang)",
   "makes": "Safety gates and extensions",
   "origin": "China",
   "leadMonths": 4,
   "targetMonths": 4.4,
   "nextOrderNo": 18
  },
  {
   "id": "elsa",
   "name": "Sasa (Elsa Baby)",
   "makes": "Potty seats, bath tubs",
   "origin": "China",
   "leadMonths": 4,
   "targetMonths": 4.4,
   "nextOrderNo": null
  },
  {
   "id": "bhadri",
   "name": "Bhadri (featherhug)",
   "makes": "Safety belts",
   "origin": "China",
   "leadMonths": 4,
   "targetMonths": 4.4,
   "nextOrderNo": null
  },
  {
   "id": "nishant",
   "name": "Nishant Sanghvi (SNGV)",
   "makes": "Socket guards, C-shape guards",
   "origin": "India",
   "leadMonths": 2,
   "targetMonths": 2.5,
   "nextOrderNo": null,
   "note": "Your sheet uses 2.5 months for Nishant. Check lead time."
  },
  {
   "id": "yogesh",
   "name": "Yogesh (Verma Enterprises)",
   "makes": "Helmets, back support, sleeping bags",
   "origin": "India",
   "leadMonths": 2,
   "targetMonths": 2.5,
   "nextOrderNo": null,
   "note": "Your sheet uses 4.5 months for Indian suppliers. Changed to 2.5 to match a 2-month lead time."
  },
  {
   "id": "sameer",
   "name": "Sameer (Vegatru)",
   "makes": "Safety belts, carriers",
   "origin": "India",
   "leadMonths": 2,
   "targetMonths": 2.5,
   "nextOrderNo": null,
   "note": "Your sheet uses 4.5 months for Indian suppliers. Changed to 2.5 to match a 2-month lead time."
  }
 ],
 "products": [
  {
   "id": "2mtr-l-shape-brown",
   "name": "2mtr L-Shape Brown",
   "supplier": "jenny",
   "asin": "B07MP3LXLY",
   "code": null,
   "manualMonthly": 400.0,
   "amazon30": 9.0,
   "other30": 61.0,
   "trend": {
    "amazonT30": 9.0,
    "amazonT90": 36.0
   },
   "otherTrend": {
    "sep": 61.0,
    "nov": 4.6
   },
   "lucknow": 0,
   "amazon": 50.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 160
    },
    {
     "order": "jenny-24",
     "qty": 720
    }
   ],
   "priceUsd": 0.68,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "2mtr-kit-brown",
   "name": "2mtr kit brown",
   "supplier": "jenny",
   "asin": "B0B74CTS5Y",
   "code": null,
   "manualMonthly": 12.0,
   "amazon30": 18.0,
   "other30": 0.0,
   "trend": {
    "amazonT30": 18.0,
    "amazonT90": 36.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 0,
   "amazon": 15.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 10,
   "cartonQty": 10,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "2mtr-4guard-l-shape-brown",
   "name": "2mtr+4guard L-Shape Brown",
   "supplier": "jenny",
   "asin": "B07JLF5Z2M",
   "code": null,
   "manualMonthly": 250.0,
   "amazon30": 19.0,
   "other30": 251.5384615,
   "trend": {
    "amazonT30": 19.0,
    "amazonT90": 124.0
   },
   "otherTrend": {
    "sep": 26.0,
    "nov": 251.5
   },
   "lucknow": 70.0,
   "amazon": 86.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 288
    }
   ],
   "priceUsd": 1.01,
   "roundTo": 72,
   "cartonQty": 72,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "5mtr-brown",
   "name": "5mtr Brown",
   "supplier": "jenny",
   "asin": "B07MR8GP2C",
   "code": null,
   "manualMonthly": 700.0,
   "amazon30": 225.0,
   "other30": 101.5384615,
   "trend": {
    "amazonT30": 225.0,
    "amazonT90": 835.0
   },
   "otherTrend": {
    "sep": 89.0,
    "nov": 101.5
   },
   "lucknow": 923.0,
   "amazon": 286.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 1100
    }
   ],
   "priceUsd": 1.6,
   "roundTo": 25,
   "cartonQty": 25,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "5mtr-kit",
   "name": "5mtr kit",
   "supplier": "jenny",
   "asin": "B0B8MXHYBG",
   "code": null,
   "manualMonthly": 12.0,
   "amazon30": 20.0,
   "other30": 0.0,
   "trend": {
    "amazonT30": 20.0,
    "amazonT90": 35.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 0,
   "amazon": 16.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 10,
   "cartonQty": 10,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "5mtr-8guard-brown",
   "name": "5mtr+8guard, Brown",
   "supplier": "jenny",
   "asin": "B07MB2G5C2",
   "code": null,
   "manualMonthly": 377.0,
   "amazon30": 68.0,
   "other30": 283.8461538,
   "trend": {
    "amazonT30": 68.0,
    "amazonT90": 153.0
   },
   "otherTrend": {
    "sep": 186.0,
    "nov": 283.8
   },
   "lucknow": 131.0,
   "amazon": 50.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 680
    },
    {
     "order": "jenny-25",
     "qty": 280
    }
   ],
   "priceUsd": 2.28,
   "roundTo": 20,
   "cartonQty": 20,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "corner-guard-brown-pack-of-10",
   "name": "Corner guard brown (pack of 10)",
   "supplier": "jenny",
   "asin": "B07BTVPJGX",
   "code": null,
   "manualMonthly": 500.0,
   "amazon30": 63.0,
   "other30": 115.3846154,
   "trend": {
    "amazonT30": 63.0,
    "amazonT90": 191.0
   },
   "otherTrend": {
    "sep": 9.0,
    "nov": 115.4
   },
   "lucknow": 117.0,
   "amazon": 101.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 300
    },
    {
     "order": "jenny-25",
     "qty": 300
    }
   ],
   "priceUsd": 1.0,
   "roundTo": 90,
   "cartonQty": 90,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "door-crack-protector-pack-of-3",
   "name": "door crack protector (pack of 3)",
   "supplier": "jenny",
   "asin": "B07XGLRXLM",
   "code": null,
   "manualMonthly": 600.0,
   "amazon30": 330.0,
   "other30": 50.0,
   "trend": {
    "amazonT30": 330.0,
    "amazonT90": 1043.0
   },
   "otherTrend": {
    "sep": 50.0,
    "nov": 48.5
   },
   "lucknow": 1114.0,
   "amazon": 363.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 1000
    },
    {
     "order": "jenny-25",
     "qty": 1000
    }
   ],
   "priceUsd": 2.1,
   "roundTo": 100,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "glove-teether-2",
   "name": "glove teether (2)",
   "supplier": "jenny",
   "asin": "B07XJ682RZ",
   "code": null,
   "manualMonthly": 188.0,
   "amazon30": 71.0,
   "other30": 101.5384615,
   "trend": {
    "amazonT30": 71.0,
    "amazonT90": 141.0
   },
   "otherTrend": {
    "sep": 48.0,
    "nov": 101.5
   },
   "lucknow": 209.0,
   "amazon": 84.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 160
    }
   ],
   "priceUsd": 1.8,
   "roundTo": 100,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "angle-lock-pack-of-4",
   "name": "angle lock (pack of 4)",
   "supplier": "jenny",
   "asin": "B09794FZ5L",
   "code": null,
   "manualMonthly": 459.0,
   "amazon30": 264.0,
   "other30": 117.6923077,
   "trend": {
    "amazonT30": 264.0,
    "amazonT90": 814.0
   },
   "otherTrend": {
    "sep": 22.0,
    "nov": 117.7
   },
   "lucknow": 672.0,
   "amazon": 365.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 750
    }
   ],
   "priceUsd": 1.71,
   "roundTo": 100,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "door-handle-lock-pack-of-2",
   "name": "door handle lock (pack of 2)",
   "supplier": "jenny",
   "asin": "B09793GMGH",
   "code": null,
   "manualMonthly": 70.0,
   "amazon30": 41.0,
   "other30": 7.0,
   "trend": {
    "amazonT30": 41.0,
    "amazonT90": 152.0
   },
   "otherTrend": {
    "sep": 7.0,
    "nov": null
   },
   "lucknow": 653.0,
   "amazon": 79.0,
   "onOrder": [],
   "priceUsd": 1.4,
   "roundTo": 100,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "potty-seat-ladder",
   "name": "potty seat ladder",
   "supplier": "jenny",
   "asin": "B09K5NJM4P",
   "code": null,
   "manualMonthly": 0.0,
   "amazon30": 0,
   "other30": 0.0,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": 6.25,
   "roundTo": 4,
   "cartonQty": 4,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "corner-guard-white-pack-of-10",
   "name": "Corner guard white (pack of 10)",
   "supplier": "jenny",
   "asin": "B09P8LM1SL",
   "code": null,
   "manualMonthly": 200.0,
   "amazon30": 74.0,
   "other30": 9.0,
   "trend": {
    "amazonT30": 74.0,
    "amazonT90": 213.0
   },
   "otherTrend": {
    "sep": 9.0,
    "nov": 6.9
   },
   "lucknow": 0,
   "amazon": 84.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 150
    },
    {
     "order": "jenny-24",
     "qty": 300
    },
    {
     "order": "jenny-25",
     "qty": 150
    }
   ],
   "priceUsd": null,
   "roundTo": 100,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "new-potty-seat",
   "name": "new potty seat",
   "supplier": "jenny",
   "asin": "B0BNN3R1ZG",
   "code": null,
   "manualMonthly": 80.0,
   "amazon30": 0,
   "other30": null,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": 2.65,
   "roundTo": 8,
   "cartonQty": 8,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "dual-locking-locks-pak-of-4",
   "name": "dual locking locks (pak of 4)",
   "supplier": "jenny",
   "asin": "B0BRC8HCQW",
   "code": null,
   "manualMonthly": 500.0,
   "amazon30": 241.0,
   "other30": 34.61538462,
   "trend": {
    "amazonT30": 241.0,
    "amazonT90": 916.0
   },
   "otherTrend": {
    "sep": 21.0,
    "nov": 34.6
   },
   "lucknow": 207.0,
   "amazon": 468.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 800
    },
    {
     "order": "jenny-25",
     "qty": 800
    }
   ],
   "priceUsd": 1.39,
   "roundTo": 70,
   "cartonQty": 70,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "white-5mtr",
   "name": "white 5mtr",
   "supplier": "jenny",
   "asin": "B0BXLW8V4T",
   "code": null,
   "manualMonthly": 475.0,
   "amazon30": 264.0,
   "other30": 159.2307692,
   "trend": {
    "amazonT30": 264.0,
    "amazonT90": 771.0
   },
   "otherTrend": {
    "sep": 116.0,
    "nov": 159.2
   },
   "lucknow": 145.0,
   "amazon": 368.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 1000
    },
    {
     "order": "jenny-24",
     "qty": 350
    },
    {
     "order": "jenny-25",
     "qty": 100
    }
   ],
   "priceUsd": 1.6,
   "roundTo": 25,
   "cartonQty": 25,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "white-5mtr-8guard",
   "name": "white 5mtr+8guard",
   "supplier": "jenny",
   "asin": "B0BXLSF4FY",
   "code": null,
   "manualMonthly": 350.0,
   "amazon30": 111.0,
   "other30": 62.30769231,
   "trend": {
    "amazonT30": 111.0,
    "amazonT90": 316.0
   },
   "otherTrend": {
    "sep": 12.0,
    "nov": 62.3
   },
   "lucknow": 168.0,
   "amazon": 117.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 300
    }
   ],
   "priceUsd": 2.28,
   "roundTo": 20,
   "cartonQty": 20,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "dcp-kit",
   "name": "dcp kit",
   "supplier": "jenny",
   "asin": "B0BRKYGJHX",
   "code": null,
   "manualMonthly": 13.0,
   "amazon30": 8.0,
   "other30": 0.0,
   "trend": {
    "amazonT30": 8.0,
    "amazonT90": 30.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 0,
   "amazon": 25.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "u-shape-edge-brown",
   "name": "U shape edge Brown",
   "supplier": "jenny",
   "asin": "B0C782NBP1",
   "code": null,
   "manualMonthly": 112.0,
   "amazon30": 71.0,
   "other30": 43.0,
   "trend": {
    "amazonT30": 71.0,
    "amazonT90": 173.0
   },
   "otherTrend": {
    "sep": 43.0,
    "nov": 2.3
   },
   "lucknow": 48.0,
   "amazon": 239.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 528
    }
   ],
   "priceUsd": 0.75,
   "roundTo": 88,
   "cartonQty": 88,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "flat-edge-protector-brown",
   "name": "Flat edge protector brown",
   "supplier": "jenny",
   "asin": "B0C786SKMC",
   "code": null,
   "manualMonthly": 300.0,
   "amazon30": 208.0,
   "other30": 74.0,
   "trend": {
    "amazonT30": 208.0,
    "amazonT90": 591.0
   },
   "otherTrend": {
    "sep": 74.0,
    "nov": 20.8
   },
   "lucknow": 834.0,
   "amazon": 214.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 240
    }
   ],
   "priceUsd": 1.05,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "flat-edge-black",
   "name": "Flat edge black",
   "supplier": "jenny",
   "asin": "B0CR3HQ2TV",
   "code": null,
   "manualMonthly": 380.0,
   "amazon30": 293.0,
   "other30": 57.69230769,
   "trend": {
    "amazonT30": 293.0,
    "amazonT90": 848.0
   },
   "otherTrend": {
    "sep": 32.0,
    "nov": 57.7
   },
   "lucknow": 48.0,
   "amazon": 437.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 240
    },
    {
     "order": "jenny-25",
     "qty": 1040
    }
   ],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "light-wood-2mtr",
   "name": "Light wood 2mtr",
   "supplier": "jenny",
   "asin": "B0CR43HT84",
   "code": null,
   "manualMonthly": 23.0,
   "amazon30": 6.0,
   "other30": 8.0,
   "trend": {
    "amazonT30": 6.0,
    "amazonT90": 30.0
   },
   "otherTrend": {
    "sep": 8.0,
    "nov": null
   },
   "lucknow": 330.0,
   "amazon": 66.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "u-shape-white-2mtr",
   "name": "U shape White 2mtr",
   "supplier": "jenny",
   "asin": "B0CR3Y5PV1",
   "code": null,
   "manualMonthly": 190.0,
   "amazon30": 55.0,
   "other30": 17.0,
   "trend": {
    "amazonT30": 55.0,
    "amazonT90": 175.0
   },
   "otherTrend": {
    "sep": 17.0,
    "nov": 2.3
   },
   "lucknow": 162.0,
   "amazon": 69.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 352
    },
    {
     "order": "jenny-24",
     "qty": 88
    },
    {
     "order": "jenny-25",
     "qty": 176
    }
   ],
   "priceUsd": null,
   "roundTo": 88,
   "cartonQty": 88,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "u-shape-black-2mtr",
   "name": "U shape black 2mtr",
   "supplier": "jenny",
   "asin": "B0D235YMN4",
   "code": null,
   "manualMonthly": 109.0,
   "amazon30": 61.0,
   "other30": 30.0,
   "trend": {
    "amazonT30": 61.0,
    "amazonT90": 188.0
   },
   "otherTrend": {
    "sep": 30.0,
    "nov": 2.3
   },
   "lucknow": 240.0,
   "amazon": 69.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 176
    }
   ],
   "priceUsd": null,
   "roundTo": 88,
   "cartonQty": 88,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "flat-edge-white",
   "name": "Flat edge white",
   "supplier": "jenny",
   "asin": "B0CR43DTSN",
   "code": null,
   "manualMonthly": 490.0,
   "amazon30": 211.0,
   "other30": 242.0,
   "trend": {
    "amazonT30": 211.0,
    "amazonT90": 584.0
   },
   "otherTrend": {
    "sep": 242.0,
    "nov": 226.2
   },
   "lucknow": 1257.0,
   "amazon": 196.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 400
    },
    {
     "order": "jenny-25",
     "qty": 160
    }
   ],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "flat-edge-wood-color",
   "name": "Flat Edge Wood Color",
   "supplier": "jenny",
   "asin": "B0CR3MKV78",
   "code": null,
   "manualMonthly": 180.0,
   "amazon30": 17.0,
   "other30": 29.0,
   "trend": {
    "amazonT30": 17.0,
    "amazonT90": 140.0
   },
   "otherTrend": {
    "sep": 29.0,
    "nov": 13.8
   },
   "lucknow": 410.0,
   "amazon": 108.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 160
    },
    {
     "order": "jenny-25",
     "qty": 160
    }
   ],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "round-transparent-corner-guard",
   "name": "Round Transparent corner guard",
   "supplier": "jenny",
   "asin": "B0CJCPNDZC",
   "code": null,
   "manualMonthly": 1300.0,
   "amazon30": 227.0,
   "other30": 740.0,
   "trend": {
    "amazonT30": 227.0,
    "amazonT90": 596.0
   },
   "otherTrend": {
    "sep": 740.0,
    "nov": 685.4
   },
   "lucknow": 697.0,
   "amazon": 252.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 1560
    },
    {
     "order": "jenny-25",
     "qty": 1800
    }
   ],
   "priceUsd": null,
   "roundTo": 120,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "transparent-edge-guard",
   "name": "Transparent edge guard",
   "supplier": "jenny",
   "asin": "B0CR3Q3P3M",
   "code": null,
   "manualMonthly": 211.0,
   "amazon30": 10.0,
   "other30": 14.0,
   "trend": {
    "amazonT30": 10.0,
    "amazonT90": 194.0
   },
   "otherTrend": {
    "sep": 14.0,
    "nov": 9.2
   },
   "lucknow": 266.0,
   "amazon": 160.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 100
    },
    {
     "order": "jenny-24",
     "qty": 240
    },
    {
     "order": "jenny-25",
     "qty": 360
    }
   ],
   "priceUsd": null,
   "roundTo": 60,
   "cartonQty": 60,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "anti-lost-leash",
   "name": "Anti lost leash",
   "supplier": "jenny",
   "asin": "B0D9JNRG8D",
   "code": null,
   "manualMonthly": 350.0,
   "amazon30": 30.0,
   "other30": 55.0,
   "trend": {
    "amazonT30": 30.0,
    "amazonT90": 405.0
   },
   "otherTrend": {
    "sep": 55.0,
    "nov": null
   },
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 700
    },
    {
     "order": "jenny-24",
     "qty": 480
    },
    {
     "order": "jenny-25",
     "qty": 400
    }
   ],
   "priceUsd": null,
   "roundTo": 88,
   "cartonQty": 88,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "2-mtr-white",
   "name": "2 mtr white",
   "supplier": "jenny",
   "asin": "B0DJ8VVYWM",
   "code": null,
   "manualMonthly": 72.0,
   "amazon30": 21.0,
   "other30": 33.0,
   "trend": {
    "amazonT30": 21.0,
    "amazonT90": 52.0
   },
   "otherTrend": {
    "sep": 33.0,
    "nov": 6.9
   },
   "lucknow": 485.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "printed-numbers-flat-edge",
   "name": "Printed numbers flat edge",
   "supplier": "jenny",
   "asin": "B0DRCKRM7J",
   "code": null,
   "manualMonthly": 1450.0,
   "amazon30": 579.0,
   "other30": 122.0,
   "trend": {
    "amazonT30": 579.0,
    "amazonT90": 1946.0
   },
   "otherTrend": {
    "sep": 122.0,
    "nov": 80.8
   },
   "lucknow": 880.0,
   "amazon": 606.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 1500
    },
    {
     "order": "jenny-24",
     "qty": 1980
    },
    {
     "order": "jenny-25",
     "qty": 1080
    }
   ],
   "priceUsd": null,
   "roundTo": 60,
   "cartonQty": 60,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "printed-bears-flat-edge",
   "name": "Printed bears flat edge",
   "supplier": "jenny",
   "asin": "B0DRCLWHQ3",
   "code": null,
   "manualMonthly": 1350.0,
   "amazon30": 544.0,
   "other30": 55.38461538,
   "trend": {
    "amazonT30": 544.0,
    "amazonT90": 2004.0
   },
   "otherTrend": {
    "sep": 25.0,
    "nov": 55.4
   },
   "lucknow": 484.0,
   "amazon": 690.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 1500
    },
    {
     "order": "jenny-24",
     "qty": 1860
    },
    {
     "order": "jenny-25",
     "qty": 1080
    }
   ],
   "priceUsd": null,
   "roundTo": 60,
   "cartonQty": 60,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "brown-u-shape-corner-guard",
   "name": "Brown U shape corner guard",
   "supplier": "jenny",
   "asin": "B0F7QZ4WJW",
   "code": null,
   "manualMonthly": 120.0,
   "amazon30": 54.0,
   "other30": 23.07692308,
   "trend": {
    "amazonT30": 54.0,
    "amazonT90": 144.0
   },
   "otherTrend": {
    "sep": 22.0,
    "nov": 23.1
   },
   "lucknow": 129.0,
   "amazon": 57.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 300
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "white-u-shape-corner-guard",
   "name": "White U shape corner guard",
   "supplier": "jenny",
   "asin": "B0F7R17KYX",
   "code": null,
   "manualMonthly": 150.0,
   "amazon30": 28.0,
   "other30": 30.0,
   "trend": {
    "amazonT30": 28.0,
    "amazonT90": 128.0
   },
   "otherTrend": {
    "sep": 30.0,
    "nov": 30.0
   },
   "lucknow": 388.0,
   "amazon": 107.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 187
    }
   ],
   "priceUsd": null,
   "roundTo": 150,
   "cartonQty": 150,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "lion-printed-nbr-edge-guard",
   "name": "Lion printed NBR edge guard",
   "supplier": "jenny",
   "asin": "B0F7RGQ2WP",
   "code": null,
   "manualMonthly": 2000.0,
   "amazon30": 496.0,
   "other30": 844.6153846,
   "trend": {
    "amazonT30": 496.0,
    "amazonT90": 2524.0
   },
   "otherTrend": {
    "sep": 336.0,
    "nov": 844.6
   },
   "lucknow": 68.0,
   "amazon": 608.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 2450
    },
    {
     "order": "jenny-24",
     "qty": 3150
    },
    {
     "order": "jenny-25",
     "qty": 1960
    }
   ],
   "priceUsd": null,
   "roundTo": 70,
   "cartonQty": 70,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "lion-printed-corner-guard",
   "name": "Lion printed corner guard",
   "supplier": "jenny",
   "asin": "B0HV49MX3B",
   "code": null,
   "manualMonthly": null,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 150.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null,
   "note": "New product (added Dec 2026): no sales history yet. Put a monthly estimate in the sheet (column E)."
  },
  {
   "id": "square-shape-transparent-corner",
   "name": "Square shape transparent corner",
   "supplier": "jenny",
   "asin": "B0F7RHLJ9W",
   "code": null,
   "manualMonthly": 52.0,
   "amazon30": 45.0,
   "other30": 4.0,
   "trend": {
    "amazonT30": 45.0,
    "amazonT90": 99.0
   },
   "otherTrend": {
    "sep": 4.0,
    "nov": 2.3
   },
   "lucknow": 730.0,
   "amazon": 23.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 120,
   "cartonQty": 120,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "l-shape-transparent-corner",
   "name": "L shape transparent corner",
   "supplier": "jenny",
   "asin": "B0F7RFVTLK",
   "code": null,
   "manualMonthly": 159.0,
   "amazon30": 82.0,
   "other30": 73.84615385,
   "trend": {
    "amazonT30": 82.0,
    "amazonT90": 198.0
   },
   "otherTrend": {
    "sep": 20.0,
    "nov": 73.8
   },
   "lucknow": 2195.0,
   "amazon": 285.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 150,
   "cartonQty": 150,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "car-print-transparent-edge-guard",
   "name": "car print transparent edge guard",
   "supplier": "jenny",
   "asin": "B0F7RBNYVF",
   "code": null,
   "manualMonthly": 70.0,
   "amazon30": 30.0,
   "other30": 11.53846154,
   "trend": {
    "amazonT30": 30.0,
    "amazonT90": 82.0
   },
   "otherTrend": {
    "sep": 6.0,
    "nov": 11.5
   },
   "lucknow": 442.0,
   "amazon": 48.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 80
    }
   ],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "chain-safety-lock",
   "name": "Chain safety lock",
   "supplier": "jenny",
   "asin": "B0F7RGKRBW",
   "code": null,
   "manualMonthly": 231.0,
   "amazon30": 52.0,
   "other30": 136.1538462,
   "trend": {
    "amazonT30": 52.0,
    "amazonT90": 224.0
   },
   "otherTrend": {
    "sep": 14.0,
    "nov": 136.2
   },
   "lucknow": 132.0,
   "amazon": 119.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 240
    }
   ],
   "priceUsd": null,
   "roundTo": 240,
   "cartonQty": 240,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "double-safety-door-stopper",
   "name": "Double safety door stopper",
   "supplier": "jenny",
   "asin": "B0F7RM5ZXT",
   "code": null,
   "manualMonthly": 198.0,
   "amazon30": 57.0,
   "other30": 117.6923077,
   "trend": {
    "amazonT30": 57.0,
    "amazonT90": 157.0
   },
   "otherTrend": {
    "sep": 1.0,
    "nov": 117.7
   },
   "lucknow": 855.0,
   "amazon": 57.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 200,
   "cartonQty": 200,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grooming-kit",
   "name": "Grooming kit",
   "supplier": "jenny",
   "asin": "B0F7R9FLJ9",
   "code": null,
   "manualMonthly": 97.0,
   "amazon30": 20.0,
   "other30": 23.07692308,
   "trend": {
    "amazonT30": 20.0,
    "amazonT90": 65.0
   },
   "otherTrend": {
    "sep": 9.0,
    "nov": 23.1
   },
   "lucknow": 258.0,
   "amazon": 21.0,
   "onOrder": [
    {
     "order": "jenny-25",
     "qty": 240
    }
   ],
   "priceUsd": null,
   "roundTo": 80,
   "cartonQty": 80,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "wedge-shape-door-stopper",
   "name": "Wedge shape door stopper",
   "supplier": "jenny",
   "asin": "B0F7RJ4F7N",
   "code": null,
   "manualMonthly": 80.0,
   "amazon30": 4.0,
   "other30": 4.615384615,
   "trend": {
    "amazonT30": 4.0,
    "amazonT90": 46.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": 4.6
   },
   "lucknow": 277.0,
   "amazon": 113.0,
   "onOrder": [
    {
     "order": "jenny-24",
     "qty": 300
    }
   ],
   "priceUsd": null,
   "roundTo": 100,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "anti-collision-silent-pad",
   "name": "Anti-collision silent pad",
   "supplier": "jenny",
   "asin": "B0F7RDNVJJ",
   "code": null,
   "manualMonthly": 100.0,
   "amazon30": 31.0,
   "other30": 3.0,
   "trend": {
    "amazonT30": 31.0,
    "amazonT90": 94.0
   },
   "otherTrend": {
    "sep": 3.0,
    "nov": 2.3
   },
   "lucknow": 10.0,
   "amazon": 16.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 360
    },
    {
     "order": "jenny-25",
     "qty": 300
    }
   ],
   "priceUsd": null,
   "roundTo": 120,
   "cartonQty": 120,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grey-silicon-corner-guard",
   "name": "Grey silicon corner guard",
   "supplier": "jenny",
   "asin": "B0F7RDYDHK",
   "code": null,
   "manualMonthly": 92.0,
   "amazon30": 25.0,
   "other30": 2.307692308,
   "trend": {
    "amazonT30": 25.0,
    "amazonT90": 110.0
   },
   "otherTrend": {
    "sep": 1.0,
    "nov": 2.3
   },
   "lucknow": 137.0,
   "amazon": 21.0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 120
    },
    {
     "order": "jenny-25",
     "qty": 150
    }
   ],
   "priceUsd": null,
   "roundTo": 150,
   "cartonQty": 150,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "multiple-transparent-edge-protector",
   "name": "Multiple Transparent Edge Protector",
   "supplier": "jenny",
   "asin": "B0FM8LH3G5",
   "code": null,
   "manualMonthly": 60.0,
   "amazon30": 9.0,
   "other30": 27.0,
   "trend": {
    "amazonT30": 9.0,
    "amazonT90": 23.0
   },
   "otherTrend": {
    "sep": 27.0,
    "nov": 16.2
   },
   "lucknow": 208.0,
   "amazon": 30.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 60,
   "cartonQty": 60,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "u-shape-locks",
   "name": "U shape locks",
   "supplier": "jenny",
   "asin": "B0FY6JJRRR",
   "code": null,
   "manualMonthly": 36.0,
   "amazon30": 23.0,
   "other30": 2.307692308,
   "trend": {
    "amazonT30": 23.0,
    "amazonT90": 80.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": 2.3
   },
   "lucknow": 228.0,
   "amazon": 65.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 150,
   "cartonQty": 150,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-bib",
   "name": "Baby Bib",
   "supplier": "jenny",
   "asin": "B0FY6QVR3G",
   "code": null,
   "manualMonthly": 12.0,
   "amazon30": 6.0,
   "other30": 4.615384615,
   "trend": {
    "amazonT30": 6.0,
    "amazonT90": 21.0
   },
   "otherTrend": {
    "sep": 1.0,
    "nov": 4.6
   },
   "lucknow": 82.0,
   "amazon": 21.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": 40,
   "cartonQty": 40,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "mag-lock-new-8-2",
   "name": "Mag lock New (8+2)",
   "supplier": "jenny",
   "asin": "B0HFRR7Q35",
   "code": null,
   "manualMonthly": null,
   "amazon30": 0,
   "other30": null,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 0
   },
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 300
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "mag-lock-new-4-1",
   "name": "Mag lock New (4+1)",
   "supplier": "jenny",
   "asin": "B0HFRWB5NJ",
   "code": null,
   "manualMonthly": null,
   "amazon30": 0,
   "other30": null,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 0
   },
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 300
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "toilet-lock",
   "name": "Toilet lock",
   "supplier": "jenny",
   "asin": null,
   "code": null,
   "manualMonthly": null,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "jenny-23",
     "qty": 80
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "new-potty-seat-3-in-1",
   "name": "new potty seat 3 in 1",
   "supplier": "elsa",
   "asin": "B0GT15H6V9",
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": 22.0,
   "other30": 10.0,
   "trend": {
    "amazonT30": 22.0,
    "amazonT90": 34.0
   },
   "otherTrend": {
    "sep": 10.0,
    "nov": 4.6
   },
   "lucknow": 115.0,
   "amazon": 20.0,
   "onOrder": [
    {
     "order": "elsa-open",
     "qty": 150
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 10,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "new-potty-seat-with-ladder",
   "name": "new potty seat with ladder",
   "supplier": "elsa",
   "asin": "B0GSZZW3F7",
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": 8.0,
   "other30": 8.0,
   "trend": {
    "amazonT30": 8.0,
    "amazonT90": 54.0
   },
   "otherTrend": {
    "sep": 8.0,
    "nov": 2.3
   },
   "lucknow": 234.0,
   "amazon": 37.0,
   "onOrder": [
    {
     "order": "elsa-open",
     "qty": 50
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 10,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "bather-grey",
   "name": "Bather Grey",
   "supplier": "elsa",
   "asin": "B0GSZPBD5D",
   "code": null,
   "manualMonthly": 280.0,
   "amazon30": 2.0,
   "other30": 147.0,
   "trend": {
    "amazonT30": 2.0,
    "amazonT90": 44.0
   },
   "otherTrend": {
    "sep": 147.0,
    "nov": 46.2
   },
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "elsa-open",
     "qty": 350
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 10,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "bath-tub-blue-with-cushion",
   "name": "Bath tub blue with cushion",
   "supplier": "elsa",
   "asin": "B0GSZPJX93",
   "code": null,
   "manualMonthly": 250.0,
   "amazon30": 18.0,
   "other30": 145.3846154,
   "trend": {
    "amazonT30": 18.0,
    "amazonT90": 41.0
   },
   "otherTrend": {
    "sep": 88.0,
    "nov": 145.4
   },
   "lucknow": 0,
   "amazon": 28.0,
   "onOrder": [
    {
     "order": "elsa-open",
     "qty": 500
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 5,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "bath-tub-blue-w-o-cushion",
   "name": "Bath tub blue w/o cushion",
   "supplier": "elsa",
   "asin": "B0GYS95M4W",
   "code": null,
   "manualMonthly": 26.0,
   "amazon30": 0,
   "other30": 20.76923077,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 5.0
   },
   "otherTrend": {
    "sep": 19.0,
    "nov": 20.8
   },
   "lucknow": 28.0,
   "amazon": 16.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 5,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-bath-stand",
   "name": "Baby Bath Stand",
   "supplier": "elsa",
   "asin": null,
   "code": null,
   "manualMonthly": null,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null,
   "note": "New product (added Dec 2026): first order of 200 in the sheet, no sales history yet."
  },
  {
   "id": "high-chair",
   "name": "High Chair",
   "supplier": "elsa",
   "asin": null,
   "code": null,
   "manualMonthly": null,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null,
   "note": "New product (added Dec 2026): first order of 100 in the sheet, no sales history yet."
  },
  {
   "id": "grey-bed-rail-6ft",
   "name": "grey bed rail 6ft",
   "supplier": "sarah",
   "asin": null,
   "code": "1a",
   "manualMonthly": 1298.0,
   "amazon30": null,
   "other30": 1138.0,
   "trend": null,
   "otherTrend": {
    "sep": 1138.0,
    "nov": 1052.3
   },
   "lucknow": 1064.0,
   "amazon": 567.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 801
    },
    {
     "order": "sarah-31",
     "qty": 561
    },
    {
     "order": "sarah-32",
     "qty": 789
    },
    {
     "order": "sarah-33",
     "qty": 900
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grey-bed-rail-6-5ft",
   "name": "grey bed rail 6.5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "2a",
   "manualMonthly": 1298.0,
   "amazon30": null,
   "other30": 1168.0,
   "trend": null,
   "otherTrend": {
    "sep": 1168.0,
    "nov": 911.5
   },
   "lucknow": 717.0,
   "amazon": 519.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 699
    },
    {
     "order": "sarah-31",
     "qty": 900
    },
    {
     "order": "sarah-32",
     "qty": 753
    },
    {
     "order": "sarah-33",
     "qty": 810
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grey-bed-rail-5ft",
   "name": "grey bed rail 5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "3a",
   "manualMonthly": 268.0,
   "amazon30": null,
   "other30": 244.0,
   "trend": null,
   "otherTrend": {
    "sep": 244.0,
    "nov": 186.9
   },
   "lucknow": 365.0,
   "amazon": 114.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 69
    },
    {
     "order": "sarah-31",
     "qty": 96
    },
    {
     "order": "sarah-32",
     "qty": 198
    },
    {
     "order": "sarah-33",
     "qty": 99
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grey-bed-rails-6-25ft",
   "name": "grey bed rails 6.25ft",
   "supplier": "sarah",
   "asin": null,
   "code": "4a",
   "manualMonthly": 464.0,
   "amazon30": null,
   "other30": 422.0,
   "trend": null,
   "otherTrend": {
    "sep": 422.0,
    "nov": 355.4
   },
   "lucknow": 321.0,
   "amazon": 225.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 357
    },
    {
     "order": "sarah-31",
     "qty": 273
    },
    {
     "order": "sarah-32",
     "qty": 312
    },
    {
     "order": "sarah-33",
     "qty": 300
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grey-bed-rails-5-5ft",
   "name": "grey bed rails 5.5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "5a",
   "manualMonthly": 74.0,
   "amazon30": null,
   "other30": 67.0,
   "trend": null,
   "otherTrend": {
    "sep": 67.0,
    "nov": 55.4
   },
   "lucknow": 161.0,
   "amazon": 42.0,
   "onOrder": [
    {
     "order": "sarah-31",
     "qty": 45
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "grey-bed-rails-7ft",
   "name": "grey bed rails 7ft",
   "supplier": "sarah",
   "asin": null,
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sarah-32",
     "qty": 51
    },
    {
     "order": "sarah-33",
     "qty": 51
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "6ft-connecting-rod",
   "name": "6ft connecting rod",
   "supplier": "sarah",
   "asin": null,
   "code": "6a",
   "manualMonthly": 76.0,
   "amazon30": null,
   "other30": 69.0,
   "trend": null,
   "otherTrend": {
    "sep": 69.0,
    "nov": 50.8
   },
   "lucknow": 76.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 20
    },
    {
     "order": "sarah-31",
     "qty": 30
    },
    {
     "order": "sarah-32",
     "qty": 80
    },
    {
     "order": "sarah-33",
     "qty": 65
    }
   ],
   "priceUsd": 1.4,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "5ft-connecting-rod",
   "name": "5ft connecting rod",
   "supplier": "sarah",
   "asin": null,
   "code": "7a",
   "manualMonthly": 12.0,
   "amazon30": null,
   "other30": 11.0,
   "trend": null,
   "otherTrend": {
    "sep": 11.0,
    "nov": 6.9
   },
   "lucknow": 92.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "6-5ft-connecting-rod",
   "name": "6.5ft connecting rod",
   "supplier": "sarah",
   "asin": null,
   "code": "8a",
   "manualMonthly": 5.0,
   "amazon30": null,
   "other30": 0.0,
   "trend": null,
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 18.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "off-white-bed-rail-6ft",
   "name": "off white bed rail 6ft",
   "supplier": "sarah",
   "asin": null,
   "code": "9a",
   "manualMonthly": 250.0,
   "amazon30": null,
   "other30": 124.6153846,
   "trend": null,
   "otherTrend": {
    "sep": 117.0,
    "nov": 124.6
   },
   "lucknow": 119.0,
   "amazon": 351.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 150
    },
    {
     "order": "sarah-31",
     "qty": 222
    },
    {
     "order": "sarah-32",
     "qty": 138
    },
    {
     "order": "sarah-33",
     "qty": 111
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "off-white-bed-rail-6-5ft",
   "name": "off white bed rail 6.5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "10a",
   "manualMonthly": 200.0,
   "amazon30": null,
   "other30": 124.6153846,
   "trend": null,
   "otherTrend": {
    "sep": 109.0,
    "nov": 124.6
   },
   "lucknow": 147.0,
   "amazon": 372.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 252
    },
    {
     "order": "sarah-31",
     "qty": 177
    },
    {
     "order": "sarah-32",
     "qty": 15
    },
    {
     "order": "sarah-33",
     "qty": 111
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "off-white-bed-rail-5ft",
   "name": "off white bed rail 5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "11a",
   "manualMonthly": 60.0,
   "amazon30": null,
   "other30": 47.0,
   "trend": null,
   "otherTrend": {
    "sep": 47.0,
    "nov": 27.7
   },
   "lucknow": 51.0,
   "amazon": 57.0,
   "onOrder": [
    {
     "order": "sarah-30",
     "qty": 60
    },
    {
     "order": "sarah-31",
     "qty": 75
    },
    {
     "order": "sarah-32",
     "qty": 27
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "off-white-bed-rails-6-25ft",
   "name": "off white bed rails 6.25ft",
   "supplier": "sarah",
   "asin": null,
   "code": "12a",
   "manualMonthly": 90.0,
   "amazon30": null,
   "other30": 69.23076923,
   "trend": null,
   "otherTrend": {
    "sep": 59.0,
    "nov": 69.2
   },
   "lucknow": 132.0,
   "amazon": 108.0,
   "onOrder": [
    {
     "order": "sarah-31",
     "qty": 33
    },
    {
     "order": "sarah-32",
     "qty": 96
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "off-white-bed-rails-5-5ft",
   "name": "off white bed rails 5.5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "13a",
   "manualMonthly": 30.0,
   "amazon30": null,
   "other30": 20.0,
   "trend": null,
   "otherTrend": {
    "sep": 20.0,
    "nov": 6.9
   },
   "lucknow": 77.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sarah-31",
     "qty": 42
    }
   ],
   "priceUsd": null,
   "roundTo": 3,
   "cartonQty": 3,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "supporting-rod-5ft",
   "name": "Supporting rod 5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "14a",
   "manualMonthly": 10.0,
   "amazon30": null,
   "other30": 4.0,
   "trend": null,
   "otherTrend": {
    "sep": 4.0,
    "nov": 2.3
   },
   "lucknow": 51.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": 2.0,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "supporting-rod-5-5ft",
   "name": "Supporting rod 5.5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "15a",
   "manualMonthly": 5.0,
   "amazon30": null,
   "other30": 0.0,
   "trend": null,
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 49.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "supporting-rod-6ft",
   "name": "Supporting rod 6ft",
   "supplier": "sarah",
   "asin": null,
   "code": "16a",
   "manualMonthly": 19.0,
   "amazon30": null,
   "other30": 17.0,
   "trend": null,
   "otherTrend": {
    "sep": 17.0,
    "nov": 11.5
   },
   "lucknow": 219.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "supporting-rod-6-25ft",
   "name": "Supporting rod 6.25ft",
   "supplier": "sarah",
   "asin": null,
   "code": "17a",
   "manualMonthly": 11.0,
   "amazon30": null,
   "other30": 6.0,
   "trend": null,
   "otherTrend": {
    "sep": 6.0,
    "nov": 4.6
   },
   "lucknow": 118.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "supporting-rod-6-5ft",
   "name": "Supporting rod 6.5ft",
   "supplier": "sarah",
   "asin": null,
   "code": "18a",
   "manualMonthly": 35.0,
   "amazon30": null,
   "other30": 25.0,
   "trend": null,
   "otherTrend": {
    "sep": 25.0,
    "nov": 6.9
   },
   "lucknow": 85.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sarah-31",
     "qty": 40
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-gate",
   "name": "safety gate",
   "supplier": "may",
   "asin": "B0CY56SHZJ",
   "code": null,
   "manualMonthly": 537.0,
   "amazon30": null,
   "other30": 452.0,
   "trend": null,
   "otherTrend": {
    "sep": 452.0,
    "nov": 309.2
   },
   "lucknow": 709.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 624
    },
    {
     "order": "may-17",
     "qty": 576
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 4,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "7-cm",
   "name": "7 cm",
   "supplier": "may",
   "asin": null,
   "code": "7cm extension",
   "manualMonthly": 200.0,
   "amazon30": null,
   "other30": 176.0,
   "trend": null,
   "otherTrend": {
    "sep": 176.0,
    "nov": 108.5
   },
   "lucknow": 341.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 150
    },
    {
     "order": "may-17",
     "qty": 200
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 25,
   "targetMonths": null
  },
  {
   "id": "14cm",
   "name": "14cm",
   "supplier": "may",
   "asin": null,
   "code": "14cm extension",
   "manualMonthly": 140.0,
   "amazon30": null,
   "other30": 94.0,
   "trend": null,
   "otherTrend": {
    "sep": 94.0,
    "nov": 73.8
   },
   "lucknow": 261.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 150
    },
    {
     "order": "may-17",
     "qty": 100
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 25,
   "targetMonths": null
  },
  {
   "id": "21cm",
   "name": "21cm",
   "supplier": "may",
   "asin": null,
   "code": "21cm extension",
   "manualMonthly": 110.0,
   "amazon30": null,
   "other30": 60.0,
   "trend": null,
   "otherTrend": {
    "sep": 60.0,
    "nov": 46.2
   },
   "lucknow": 236.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 90
    },
    {
     "order": "may-17",
     "qty": 80
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 10,
   "targetMonths": null
  },
  {
   "id": "28cm",
   "name": "28cm",
   "supplier": "may",
   "asin": null,
   "code": "28cm extension",
   "manualMonthly": 75.0,
   "amazon30": null,
   "other30": 50.0,
   "trend": null,
   "otherTrend": {
    "sep": 50.0,
    "nov": 23.1
   },
   "lucknow": 168.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 60
    },
    {
     "order": "may-17",
     "qty": 60
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 10,
   "targetMonths": null
  },
  {
   "id": "35cm",
   "name": "35cm",
   "supplier": "may",
   "asin": null,
   "code": "35cm extension",
   "manualMonthly": 55.0,
   "amazon30": null,
   "other30": 35.0,
   "trend": null,
   "otherTrend": {
    "sep": 35.0,
    "nov": 25.4
   },
   "lucknow": 113.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 50
    },
    {
     "order": "may-17",
     "qty": 40
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 10,
   "targetMonths": null
  },
  {
   "id": "42cm",
   "name": "42cm",
   "supplier": "may",
   "asin": null,
   "code": "42cm extension",
   "manualMonthly": 50.0,
   "amazon30": null,
   "other30": 26.0,
   "trend": null,
   "otherTrend": {
    "sep": 26.0,
    "nov": 13.8
   },
   "lucknow": 196.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 25,
   "targetMonths": null
  },
  {
   "id": "49cm",
   "name": "49cm",
   "supplier": "may",
   "asin": null,
   "code": "49cm extension",
   "manualMonthly": 72.0,
   "amazon30": null,
   "other30": 65.0,
   "trend": null,
   "otherTrend": {
    "sep": 65.0,
    "nov": 34.6
   },
   "lucknow": 127.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 40
    },
    {
     "order": "may-17",
     "qty": 130
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 5,
   "targetMonths": null
  },
  {
   "id": "retractable-gate",
   "name": "Retractable Gate",
   "supplier": "may",
   "asin": null,
   "code": null,
   "manualMonthly": null,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-17",
     "qty": 100
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "u-shape-bolts",
   "name": "u shape bolts",
   "supplier": "may",
   "asin": null,
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 90.0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "may-16",
     "qty": 50
    },
    {
     "order": "may-17",
     "qty": 50
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": 5,
   "targetMonths": null
  },
  {
   "id": "y-shape-bolts",
   "name": "y shape bolts",
   "supplier": "may",
   "asin": null,
   "code": null,
   "manualMonthly": 100.0,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 190.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-safety-helmet-car-print",
   "name": "Baby Safety Helmet car print",
   "supplier": "yogesh",
   "asin": "B0FNK76GBJ",
   "code": null,
   "manualMonthly": 200.0,
   "amazon30": 50.0,
   "other30": 60.0,
   "trend": {
    "amazonT30": 50.0,
    "amazonT90": 180.0
   },
   "otherTrend": {
    "sep": 60.0,
    "nov": 30.0
   },
   "lucknow": 591.0,
   "amazon": 187.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 200,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-safety-helmet-animal-print",
   "name": "Baby Safety Helmet animal print",
   "supplier": "yogesh",
   "asin": "B0GHNR1S3J",
   "code": null,
   "manualMonthly": 117.0,
   "amazon30": 12.0,
   "other30": 83.0,
   "trend": {
    "amazonT30": 12.0,
    "amazonT90": 50.0
   },
   "otherTrend": {
    "sep": 83.0,
    "nov": 9.2
   },
   "lucknow": 192.0,
   "amazon": 135.0,
   "onOrder": [
    {
     "order": "yogesh-3",
     "qty": 50
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-safety-helmet-blue-premium",
   "name": "Baby Safety Helmet blue premium",
   "supplier": "yogesh",
   "asin": "B0GNRJ4W3V",
   "code": null,
   "manualMonthly": 33.0,
   "amazon30": 8.0,
   "other30": 13.84615385,
   "trend": {
    "amazonT30": 8.0,
    "amazonT90": 30.0
   },
   "otherTrend": {
    "sep": 9.0,
    "nov": 13.8
   },
   "lucknow": 176.0,
   "amazon": 38.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 24,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-back-support-honey-bee",
   "name": "Baby back support (honey bee)",
   "supplier": "yogesh",
   "asin": "B0GNSM83ZV",
   "code": null,
   "manualMonthly": 47.0,
   "amazon30": 15.0,
   "other30": 24.0,
   "trend": {
    "amazonT30": 15.0,
    "amazonT90": 43.0
   },
   "otherTrend": {
    "sep": 24.0,
    "nov": 9.2
   },
   "lucknow": 104.0,
   "amazon": 32.0,
   "onOrder": [
    {
     "order": "yogesh-3",
     "qty": 20
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-back-support-pink-rabbit",
   "name": "Baby back support (pink rabbit)",
   "supplier": "yogesh",
   "asin": "B0GXBDJLHM",
   "code": null,
   "manualMonthly": 23.0,
   "amazon30": 5.0,
   "other30": 2.307692308,
   "trend": {
    "amazonT30": 5.0,
    "amazonT90": 24.0
   },
   "otherTrend": {
    "sep": 1.0,
    "nov": 2.3
   },
   "lucknow": 66.0,
   "amazon": 14.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-back-support-blue-rabbit",
   "name": "Baby back support (blue rabbit)",
   "supplier": "yogesh",
   "asin": "B0GXBM1LYN",
   "code": null,
   "manualMonthly": 35.0,
   "amazon30": 7.0,
   "other30": 10.0,
   "trend": {
    "amazonT30": 7.0,
    "amazonT90": 20.0
   },
   "otherTrend": {
    "sep": 10.0,
    "nov": 2.3
   },
   "lucknow": 0,
   "amazon": 18.0,
   "onOrder": [
    {
     "order": "yogesh-3",
     "qty": 100
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-sleeping-bag-green",
   "name": "Baby sleeping bag (Green)",
   "supplier": "yogesh",
   "asin": "B0GL329N7H",
   "code": null,
   "manualMonthly": 105.0,
   "amazon30": 66.0,
   "other30": 43.84615385,
   "trend": {
    "amazonT30": 66.0,
    "amazonT90": 113.0
   },
   "otherTrend": {
    "sep": 21.0,
    "nov": 43.8
   },
   "lucknow": 39.0,
   "amazon": 57.0,
   "onOrder": [
    {
     "order": "yogesh-3",
     "qty": 200
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-sleeping-bag-off-white",
   "name": "Baby sleeping bag (Off White)",
   "supplier": "yogesh",
   "asin": "B0HH8WLJTC",
   "code": null,
   "manualMonthly": 34.0,
   "amazon30": 30.0,
   "other30": 4.615384615,
   "trend": {
    "amazonT30": 30.0,
    "amazonT90": 44.0
   },
   "otherTrend": {
    "sep": 2.0,
    "nov": 4.6
   },
   "lucknow": 87.0,
   "amazon": 45.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "heart-blanket",
   "name": "Heart blanket",
   "supplier": "yogesh",
   "asin": "B0HD6TGL4S",
   "code": null,
   "manualMonthly": 20.0,
   "amazon30": 1.0,
   "other30": 4.615384615,
   "trend": {
    "amazonT30": 1.0,
    "amazonT90": 18.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": 4.6
   },
   "lucknow": 73.0,
   "amazon": 17.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "parachute-blanket",
   "name": "Parachute blanket",
   "supplier": "yogesh",
   "asin": "B0HD6TRBMY",
   "code": null,
   "manualMonthly": 20.0,
   "amazon30": 0,
   "other30": 0.0,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 4.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 13.0,
   "amazon": 10.0,
   "onOrder": [
    {
     "order": "yogesh-3",
     "qty": 50
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "girraffe-blanket",
   "name": "Girraffe blanket",
   "supplier": "yogesh",
   "asin": "B0HD72V4W8",
   "code": null,
   "manualMonthly": 20.0,
   "amazon30": 4.0,
   "other30": 0.0,
   "trend": {
    "amazonT30": 4.0,
    "amazonT90": 17.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 56.0,
   "amazon": 8.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-memoryfoam-pillow",
   "name": "Baby Memoryfoam Pillow",
   "supplier": "yogesh",
   "asin": "B0FNK77ZZ4",
   "code": null,
   "manualMonthly": 12.0,
   "amazon30": 0,
   "other30": 11.0,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 0
   },
   "otherTrend": {
    "sep": 11.0,
    "nov": 2.3
   },
   "lucknow": 50.0,
   "amazon": 0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 200,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "12-socket-pack-of-12",
   "name": "12 socket (pack of 12)",
   "supplier": "nishant",
   "asin": "B07JNF1XPY",
   "code": null,
   "manualMonthly": 1052.0,
   "amazon30": 78.0,
   "other30": 830.7692308,
   "trend": {
    "amazonT30": 78.0,
    "amazonT90": 317.0
   },
   "otherTrend": {
    "sep": 308.0,
    "nov": 830.8
   },
   "lucknow": 1621.0,
   "amazon": 252.9,
   "onOrder": [
    {
     "order": "nishant-3",
     "qty": 1500
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 330,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "4-c-shape-door-guard-including-all-pack-of-4-6-8",
   "name": "4 c-shape door guard including all pack of -4+6+8",
   "supplier": "nishant",
   "asin": "B08132NL9P",
   "code": null,
   "manualMonthly": 453.0,
   "amazon30": 89.0,
   "other30": 276.9230769,
   "trend": {
    "amazonT30": 89.0,
    "amazonT90": 249.0
   },
   "otherTrend": {
    "sep": 107.0,
    "nov": 276.9
   },
   "lucknow": 519.0,
   "amazon": 406.8,
   "onOrder": [
    {
     "order": "nishant-3",
     "qty": 560
    }
   ],
   "priceUsd": 1.0,
   "roundTo": null,
   "cartonQty": 100,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-grey",
   "name": "Safety belt grey",
   "supplier": "bhadri",
   "asin": "B0D2H69X3S",
   "code": null,
   "manualMonthly": 59.0,
   "amazon30": 6.0,
   "other30": 27.0,
   "trend": {
    "amazonT30": 6.0,
    "amazonT90": 48.0
   },
   "otherTrend": {
    "sep": 27.0,
    "nov": 16.2
   },
   "lucknow": 161.0,
   "amazon": 59.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 88,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-cartoon-blue",
   "name": "Safety Belt Cartoon Blue",
   "supplier": "sameer",
   "asin": "B0FRSX1GZC",
   "code": null,
   "manualMonthly": 130.0,
   "amazon30": 24.0,
   "other30": 39.23076923,
   "trend": {
    "amazonT30": 24.0,
    "amazonT90": 169.0
   },
   "otherTrend": {
    "sep": 29.0,
    "nov": 39.2
   },
   "lucknow": 230.0,
   "amazon": 159.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 50,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-cartoon-red",
   "name": "Safety Belt Cartoon Red",
   "supplier": "sameer",
   "asin": "B0FRSS8ZCW",
   "code": null,
   "manualMonthly": 80.0,
   "amazon30": 7.0,
   "other30": 62.30769231,
   "trend": {
    "amazonT30": 7.0,
    "amazonT90": 65.0
   },
   "otherTrend": {
    "sep": 24.0,
    "nov": 62.3
   },
   "lucknow": 265.0,
   "amazon": 150.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 50,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-cartoon-green",
   "name": "Safety Belt Cartoon Green",
   "supplier": "sameer",
   "asin": "B0FRSYZ2SZ",
   "code": null,
   "manualMonthly": 100.0,
   "amazon30": 30.0,
   "other30": 39.23076923,
   "trend": {
    "amazonT30": 30.0,
    "amazonT90": 218.0
   },
   "otherTrend": {
    "sep": 38.0,
    "nov": 39.2
   },
   "lucknow": 612.0,
   "amazon": 217.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 50,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-print-red",
   "name": "Safety belt Print Red",
   "supplier": "sameer",
   "asin": "B0HH8WFTNN",
   "code": null,
   "manualMonthly": 10.0,
   "amazon30": 0,
   "other30": 4.615384615,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 1.0
   },
   "otherTrend": {
    "sep": 1.0,
    "nov": 4.6
   },
   "lucknow": 100.0,
   "amazon": 44.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-print-green",
   "name": "Safety belt Print Green",
   "supplier": "sameer",
   "asin": "B0HH8YN8Z7",
   "code": null,
   "manualMonthly": 60.0,
   "amazon30": 13.0,
   "other30": 41.53846154,
   "trend": {
    "amazonT30": 13.0,
    "amazonT90": 20.0
   },
   "otherTrend": {
    "sep": 25.0,
    "nov": 41.5
   },
   "lucknow": 65.0,
   "amazon": 32.0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 100
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-box-black",
   "name": "Safety Belt Box Black",
   "supplier": "sameer",
   "asin": "B0GSFDQWW9",
   "code": null,
   "manualMonthly": 88.0,
   "amazon30": 11.0,
   "other30": 38.0,
   "trend": {
    "amazonT30": 11.0,
    "amazonT90": 77.0
   },
   "otherTrend": {
    "sep": 38.0,
    "nov": 34.6
   },
   "lucknow": 43.0,
   "amazon": 106.0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 150
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": 1,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "safety-belt-box-pink",
   "name": "Safety Belt Box Pink",
   "supplier": "sameer",
   "asin": "B0GSF72GKB",
   "code": null,
   "manualMonthly": 28.0,
   "amazon30": 9.0,
   "other30": 15.0,
   "trend": {
    "amazonT30": 9.0,
    "amazonT90": 16.0
   },
   "otherTrend": {
    "sep": 15.0,
    "nov": 2.3
   },
   "lucknow": 14.0,
   "amazon": 32.0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 50
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-carrier-blue",
   "name": "Baby carrier blue",
   "supplier": "sameer",
   "asin": "B0HCJN6FRN",
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": 1.0,
   "other30": 14.0,
   "trend": {
    "amazonT30": 1.0,
    "amazonT90": 7.0
   },
   "otherTrend": {
    "sep": 14.0,
    "nov": 6.9
   },
   "lucknow": 0,
   "amazon": 5.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-carrier-grey",
   "name": "Baby carrier grey",
   "supplier": "sameer",
   "asin": "B0HCJBH5FC",
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": 0,
   "other30": 15.0,
   "trend": {
    "amazonT30": 0,
    "amazonT90": 12.0
   },
   "otherTrend": {
    "sep": 15.0,
    "nov": 4.6
   },
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 100
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-carrier-pink",
   "name": "Baby carrier pink",
   "supplier": "sameer",
   "asin": "B0HCJMVC6Z",
   "code": null,
   "manualMonthly": 30.0,
   "amazon30": 1.0,
   "other30": 11.53846154,
   "trend": {
    "amazonT30": 1.0,
    "amazonT90": 6.0
   },
   "otherTrend": {
    "sep": 9.0,
    "nov": 11.5
   },
   "lucknow": 0,
   "amazon": 5.0,
   "onOrder": [],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "baby-carrier-black",
   "name": "Baby carrier black",
   "supplier": "sameer",
   "asin": "B0HCJ9W8KM",
   "code": null,
   "manualMonthly": 50.0,
   "amazon30": 11.0,
   "other30": 20.76923077,
   "trend": {
    "amazonT30": 11.0,
    "amazonT90": 11.0
   },
   "otherTrend": {
    "sep": 0.0,
    "nov": null
   },
   "lucknow": 16.0,
   "amazon": 18.0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 100
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "green-sling",
   "name": "Green Sling",
   "supplier": "sameer",
   "asin": null,
   "code": null,
   "manualMonthly": 10.0,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 150
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  },
  {
   "id": "black-sling",
   "name": "Black Sling",
   "supplier": "sameer",
   "asin": null,
   "code": null,
   "manualMonthly": 10.0,
   "amazon30": null,
   "other30": null,
   "trend": null,
   "otherTrend": null,
   "lucknow": 0,
   "amazon": 0,
   "onOrder": [
    {
     "order": "sameer-1",
     "qty": 150
    }
   ],
   "priceUsd": null,
   "roundTo": null,
   "cartonQty": null,
   "minQty": null,
   "targetMonths": null
  }
 ],
 "orders": [
  {
   "id": "jenny-23",
   "supplier": "jenny",
   "no": "23rd",
   "ref": "JC20260728",
   "stage": 9,
   "eta": "2026-12-06",
   "docs": {
    "insurance": true,
    "hdfc": true,
    "tlx": true,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Confirm checklist with agent: share PI, PL and policy docs",
   "log": [
    "Railed out 21 Nov",
    "HDFC compliance done 23 Nov",
    "ETA PPG 30 Nov"
   ]
  },
  {
   "id": "jenny-24",
   "supplier": "jenny",
   "no": "24th",
   "ref": "JC202610-7",
   "stage": 7,
   "eta": "2027-01-05",
   "docs": {
    "insurance": true,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Get booking status from Amit",
   "log": [
    "Order finished 18 Nov",
    "2nd request letter 13 Nov",
    "ETD 28 Nov"
   ]
  },
  {
   "id": "jenny-25",
   "supplier": "jenny",
   "no": "25th",
   "ref": "JC20261113",
   "stage": 2,
   "eta": "2027-01-28",
   "docs": {
    "insurance": false,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Get completion date from Jenny",
   "log": [
    "1st request letter 14 Nov",
    "Completion expected 7 Dec"
   ]
  },
  {
   "id": "sarah-28",
   "supplier": "sarah",
   "no": "28th",
   "ref": "POCB2026025",
   "stage": 8,
   "eta": "2026-12-05",
   "docs": {
    "insurance": true,
    "hdfc": false,
    "tlx": true,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "PL not received. Do HDFC compliance on arrival.",
   "log": [
    "Reached Mundra 23 Nov",
    "B/L 4 CBM higher, asked for PL"
   ],
   "noLines": true
  },
  {
   "id": "sarah-29",
   "supplier": "sarah",
   "no": "29th",
   "ref": "POCB2026026",
   "stage": 7,
   "eta": "2026-12-12",
   "docs": {
    "insurance": true,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Need TLX docs from Amit",
   "log": [
    "ETD 18 Nov",
    "ETA Mundra 1 Dec"
   ],
   "noLines": true
  },
  {
   "id": "sarah-30",
   "supplier": "sarah",
   "no": "30th",
   "ref": "POCB2026029",
   "stage": 7,
   "eta": "2026-12-20",
   "cartons": 797,
   "cbm": 33.07,
   "docs": {
    "insurance": true,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Need TLX docs",
   "log": [
    "ETD 25 Nov",
    "ETA Nhava Sheva 9 Dec",
    "797 cartons, 6,900 kg, 33.07 CBM"
   ]
  },
  {
   "id": "sarah-31",
   "supplier": "sarah",
   "no": "31st",
   "ref": "POCB2026030",
   "stage": 3,
   "eta": "2027-01-15",
   "docs": {
    "insurance": false,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "2nd payment raised 24 Nov. Confirm it went through.",
   "log": [
    "1st request letter 16 Oct",
    "Completion 25 Nov"
   ]
  },
  {
   "id": "sarah-32",
   "supplier": "sarah",
   "no": "32nd",
   "ref": "POCB2026031",
   "stage": 2,
   "eta": "2027-02-01",
   "docs": {
    "insurance": false,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Follow up on payment update",
   "log": [
    "1st payment requested 16 Nov",
    "Completion expected 10 Dec"
   ]
  },
  {
   "id": "sarah-33",
   "supplier": "sarah",
   "no": "33rd",
   "ref": "POCB2026032",
   "stage": 0,
   "eta": "2027-02-25",
   "docs": {
    "insurance": false,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "1st payment requested 27 Nov",
   "log": [
    "PI confirmed 25 Nov"
   ]
  },
  {
   "id": "may-15",
   "supplier": "may",
   "no": "15th",
   "ref": "SH-JL-M-20260903",
   "stage": 7,
   "eta": "2026-12-12",
   "docs": {
    "insurance": true,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Need TLX docs",
   "log": [
    "ETD 18 Nov",
    "ETA Mundra 1 Dec",
    "Plastic gate sample added free"
   ],
   "noLines": true
  },
  {
   "id": "may-16",
   "supplier": "may",
   "no": "16th",
   "ref": "SH-JL-M-20261027",
   "stage": 2,
   "eta": "2027-02-05",
   "docs": {
    "insurance": false,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "Completion due 15 Dec",
   "log": [
    "1st request letter 29 Oct",
    "Retractable gate added"
   ]
  },
  {
   "id": "may-17",
   "supplier": "may",
   "no": "17th",
   "ref": "SH-JL-M-20261125",
   "stage": 0,
   "eta": "2027-02-25",
   "docs": {
    "insurance": false,
    "hdfc": false,
    "tlx": false,
    "pl": false,
    "boe": false,
    "ewaybill": false
   },
   "pending": "1st request letter sent 27 Nov",
   "log": [
    "PI 25 Nov",
    "Completion due 6 Jan 2027"
   ]
  },
  {
   "id": "elsa-open",
   "supplier": "elsa",
   "no": "Open order",
   "ref": "Not in tracking tab",
   "stage": 2,
   "eta": "2027-02-15",
   "docs": {},
   "pending": "Add this order to tracking with its PI number",
   "log": []
  },
  {
   "id": "yogesh-3",
   "supplier": "yogesh",
   "no": "Open order",
   "ref": "Not in tracking tab",
   "stage": 0,
   "eta": "2026-12-20",
   "docs": {},
   "pending": "Add dispatch date",
   "log": []
  },
  {
   "id": "nishant-3",
   "supplier": "nishant",
   "no": "Open order",
   "ref": "Not in tracking tab",
   "stage": 0,
   "eta": "2026-12-20",
   "docs": {},
   "pending": "Add dispatch date",
   "log": []
  },
  {
   "id": "sameer-1",
   "supplier": "sameer",
   "no": "Open order",
   "ref": "Not in tracking tab",
   "stage": 0,
   "eta": "2026-12-15",
   "docs": {},
   "pending": "Add dispatch date",
   "log": []
  }
 ],
 "mails": [
  {
   "id": "m1",
   "category": "shipping",
   "from": "Amit (forwarder)",
   "subject": "Booking confirmed JC202610-7, ETD 28 Nov",
   "received": "2026-12-01T10:05",
   "snippet": "Container loaded at Ningbo. ETD 28 Nov, ETA Mundra 18 Dec. B/L draft attached for approval.",
   "attachments": [
    "BL_draft_JC202610-7.pdf"
   ],
   "ref": {
    "type": "order",
    "value": "JC202610-7",
    "link": "jenny-24"
   },
   "found": [
    "ETD 28 Nov",
    "ETA Mundra 18 Dec",
    "B/L draft"
   ],
   "proposals": [
    {
     "kind": "eta",
     "eta": "2026-12-29",
     "by": "rule",
     "why": "ETA Mundra 18 Dec + 11 days to Lucknow (your usual gap)"
    },
    {
     "kind": "log",
     "text": "ETD 28 Nov, ETA Mundra 18 Dec. B/L draft received for approval",
     "by": "rule",
     "why": "dates after ETD and ETA"
    }
   ]
  },
  {
   "id": "m2",
   "category": "supplier",
   "from": "May (Jinglang)",
   "subject": "PI revised SH-JL-M-20261125",
   "received": "2026-12-01T09:40",
   "snippet": "Please check revised PI. Added retractable gate as discussed. Production 35 days after advance.",
   "attachments": [
    "PI_SH-JL-M-20261125_rev2.xlsx"
   ],
   "ref": {
    "type": "order",
    "value": "SH-JL-M-20261125",
    "link": "may-17"
   },
   "found": [
    "PI",
    "revised"
   ],
   "proposals": [
    {
     "kind": "qty",
     "by": "ai",
     "why": "read from the PI attachment and matched to your product names",
     "lines": [
      {
       "productId": "safety-gate",
       "name": "safety gate",
       "qty": 576
      },
      {
       "productId": "retractable-gate",
       "name": "Retractable Gate",
       "qty": 100
      },
      {
       "productId": "7-cm",
       "name": "7 cm",
       "qty": 225
      },
      {
       "productId": "14cm",
       "name": "14cm",
       "qty": 125
      },
      {
       "productId": "21cm",
       "name": "21cm",
       "qty": 90
      },
      {
       "productId": "28cm",
       "name": "28cm",
       "qty": 50
      },
      {
       "productId": "35cm",
       "name": "35cm",
       "qty": 50
      },
      {
       "productId": "42cm",
       "name": "42cm",
       "qty": 30
      },
      {
       "productId": "49cm",
       "name": "49cm",
       "qty": 30
      },
      {
       "productId": "u-shape-bolts",
       "name": "u shape bolts",
       "qty": 50
      }
     ]
    },
    {
     "kind": "log",
     "text": "Revised PI received 1 Dec (retractable gate added)",
     "by": "rule",
     "why": "'PI' and 'revised' in the subject"
    }
   ]
  },
  {
   "id": "m3",
   "category": "supplier",
   "from": "Jenny (Jiacheng)",
   "subject": "PI JC20261201AN for your confirmation",
   "received": "2026-12-01T08:55",
   "snippet": "Dear, PI for the new order is attached as per your list. Please confirm so we can arrange production.",
   "attachments": [
    "PI_JC20261201AN.xlsx"
   ],
   "ref": {
    "type": "newOrder",
    "value": "JC20261201AN",
    "link": null
   },
   "found": [
    "PI",
    "new order"
   ],
   "proposals": [
    {
     "kind": "newOrder",
     "supplier": "jenny",
     "no": "26th",
     "ref": "JC20261201AN",
     "by": "rule",
     "why": "PI number not in order tracking yet"
    }
   ]
  },
  {
   "id": "m4",
   "category": "payment",
   "from": "HDFC Bank",
   "subject": "Outward remittance processed, ref POCB2026030",
   "received": "2026-11-30T17:22",
   "snippet": "Your outward remittance of USD against invoice POCB2026030 has been processed.",
   "attachments": [
    "Remittance_advice.pdf"
   ],
   "ref": {
    "type": "order",
    "value": "POCB2026030",
    "link": "sarah-31"
   },
   "found": [
    "remittance processed"
   ],
   "proposals": [
    {
     "kind": "stage",
     "stage": 5,
     "by": "rule",
     "why": "'remittance processed' from the bank",
     "stageName": "Balance paid"
    },
    {
     "kind": "log",
     "text": "2nd payment done 30 Nov",
     "by": "rule",
     "why": "bank mail date"
    }
   ]
  },
  {
   "id": "m5",
   "category": "shipping",
   "from": "Amit (forwarder)",
   "subject": "Telex release POCB2026026",
   "received": "2026-11-30T15:10",
   "snippet": "Please find telex release for the shipment. Kindly share PL for BOE filing.",
   "attachments": [
    "Telex_POCB2026026.pdf"
   ],
   "ref": {
    "type": "order",
    "value": "POCB2026026",
    "link": "sarah-29"
   },
   "found": [
    "telex",
    "PL",
    "BOE"
   ],
   "proposals": [
    {
     "kind": "doc",
     "doc": "tlx",
     "by": "rule",
     "why": "'telex release' with an attachment"
    },
    {
     "kind": "log",
     "text": "TLX received 30 Nov. Agent asking for PL for BOE",
     "by": "rule",
     "why": "'PL' and 'BOE' mentioned"
    }
   ]
  },
  {
   "id": "m6",
   "category": "shipping",
   "from": "DS Logistics",
   "subject": "Arrival notice Mundra, SH-JL-M-20260903",
   "received": "2026-12-01T07:30",
   "snippet": "Vessel arrived at Mundra on 1 Dec. Container under discharge, rail out expected 4 Dec.",
   "attachments": [],
   "ref": {
    "type": "order",
    "value": "SH-JL-M-20260903",
    "link": "may-15"
   },
   "found": [
    "arrived",
    "Mundra",
    "rail out 4 Dec"
   ],
   "proposals": [
    {
     "kind": "stage",
     "stage": 8,
     "by": "rule",
     "why": "'arrived' and 'Mundra'",
     "stageName": "At Indian port"
    },
    {
     "kind": "log",
     "text": "Arrived Mundra 1 Dec, rail out expected 4 Dec",
     "by": "rule",
     "why": "dates in the mail"
    }
   ]
  },
  {
   "id": "m7",
   "category": "inventory",
   "from": "Lucknow warehouse",
   "subject": "Received POCB2026025, 312 cartons",
   "received": "2026-12-01T12:15",
   "snippet": "Truck unloaded. 312 cartons received against POCB2026025. 2 cartons damaged, photos attached.",
   "attachments": [
    "unload_photos.zip"
   ],
   "ref": {
    "type": "order",
    "value": "POCB2026025",
    "link": "sarah-28"
   },
   "found": [
    "received",
    "312 cartons",
    "damaged"
   ],
   "proposals": [
    {
     "kind": "stage",
     "stage": 10,
     "by": "rule",
     "why": "'received' from the warehouse",
     "stageName": "In Lucknow"
    },
    {
     "kind": "log",
     "text": "Reached Lucknow 1 Dec, 312 cartons, 2 damaged",
     "by": "rule",
     "why": "numbers in the mail"
    }
   ]
  },
  {
   "id": "m8",
   "category": "supplier",
   "from": "Jenny (Jiacheng)",
   "subject": "Re: JC20261113 production",
   "received": "2026-11-30T16:05",
   "snippet": "Goods will be ready on 9 Dec, will share packing list before booking.",
   "attachments": [],
   "ref": {
    "type": "order",
    "value": "JC20261113",
    "link": "jenny-25"
   },
   "found": [
    "ready on 9 Dec"
   ],
   "proposals": [
    {
     "kind": "log",
     "text": "Goods ready 9 Dec",
     "by": "rule",
     "why": "date after 'ready'"
    }
   ]
  },
  {
   "id": "m9",
   "category": "supplier",
   "from": "Sarah (Xiuyuan)",
   "subject": "Packing list",
   "received": "2026-11-29T18:47",
   "snippet": "Dear, packing list attached for your checking.",
   "attachments": [
    "PL.xlsx"
   ],
   "ref": {
    "type": null,
    "value": null,
    "link": null
   },
   "found": [
    "packing list"
   ],
   "proposals": []
  },
  {
   "id": "m10",
   "category": "delivery",
   "from": "Delhivery",
   "subject": "Delivery exception, AWB 1504866219376",
   "received": "2026-12-01T11:02",
   "snippet": "Shipment could not be delivered: customer not reachable. Will be returned to origin after 2 attempts.",
   "attachments": [],
   "ref": {
    "type": "awb",
    "value": "1504866219376",
    "link": "rto-1504866219376"
   },
   "found": [
    "could not be delivered",
    "returned to origin"
   ],
   "proposals": [
    {
     "kind": "rto",
     "status": "Undelivered, RTO likely",
     "by": "rule",
     "why": "'returned to origin'"
    }
   ]
  },
  {
   "id": "m11",
   "category": "returns",
   "from": "Amazon Seller Central",
   "subject": "Return authorization requested, order 407-3821132-7536310",
   "received": "2026-11-30T09:18",
   "snippet": "A customer has requested a return. Reason: item defective. Authorize within 2 days.",
   "attachments": [],
   "ref": {
    "type": "amazonOrder",
    "value": "407-3821132-7536310",
    "link": "rto-7D114176258"
   },
   "found": [
    "return",
    "defective",
    "authorize within 2 days"
   ],
   "proposals": [
    {
     "kind": "rto",
     "status": "Return requested, defective",
     "by": "rule",
     "why": "'return authorization requested'"
    }
   ]
  }
 ],
 "returns": [
  {
   "id": "rto-1504866219376",
   "awb": "1504866219376",
   "courier": "Delhivery",
   "amazonOrder": "408-8869524-3736316",
   "status": "",
   "comment": ""
  },
  {
   "id": "rto-7D114176258",
   "awb": "7D114176258",
   "courier": "DTDC",
   "amazonOrder": "407-3821132-7536310",
   "status": "ok",
   "comment": ""
  }
 ],
 "checklist": [
  "thankyou card inside booklet",
  "barcode check",
  "booklet like leaflet, not on single page",
  "green cover on top of cartons",
  "product label on shorter side of green cover",
  "18mm 3M tape in NBR products",
  "wider tape in nbr products",
  "wider tape in angle locks",
  "potty seat cushion velcro already pasted on seat",
  "potty seat anti slip stick already in grooves",
  "hook with potty seat",
  "angle locks in bigger pouches..not tight pouches"
 ],
 "orderColumns": {
  "jenny": [
   "jenny-23",
   "jenny-24",
   "jenny-25",
   "jenny-26"
  ],
  "sarah": [
   "sarah-30",
   "sarah-31",
   "sarah-32",
   "sarah-33"
  ],
  "may": [
   "may-16",
   "may-17",
   null,
   null
  ],
  "elsa": [
   "elsa-open",
   null,
   null,
   null
  ],
  "yogesh": [
   "yogesh-1",
   "yogesh-2",
   "yogesh-3",
   null
  ],
  "nishant": [
   null,
   null,
   "nishant-3",
   null
  ],
  "bhadri": [
   null,
   null,
   null,
   null
  ],
  "sameer": [
   "sameer-1",
   null,
   null,
   null
  ]
 },
 "mailCategories": [
  [
   "supplier",
   "Supplier orders"
  ],
  [
   "shipping",
   "Shipping and customs"
  ],
  [
   "payment",
   "Payments"
  ],
  [
   "inventory",
   "Warehouse"
  ],
  [
   "delivery",
   "Delivery issues"
  ],
  [
   "returns",
   "Return authorisation"
  ]
 ]
};
