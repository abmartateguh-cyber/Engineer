<!-- claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,IEC-61511,IEC-60909,IAPWS-IF97 -->
# Front-End Engineering Design (FEED) Dossier: 33.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP)

**Package No**: LNG-CCPP-33MW-FEED-001 | **Revision**: 0 | **Status**: Issued for FEED Review (IFR) | **Date**: 2026-11-18

## 1. Executive Power & Thermal Performance Summary (33.0 MWe CCPP)

| Parameter | Value | Unit | Basis / Standard |
|---|---|---|---|
| **Combined Cycle Gross Output** | **33.00** | **MWe** | 1x1x1 Block (GTG + HRSG + STG) |
| **Gas Turbine Generator (GT-4001)** | **24.20** | **MWe** | GE LM2500+G4 DLE @ 32 °C Site (11.0 kV) |
| **Steam Turbine Generator (ST-5001)** | **8.80** | **MWe** | API 612 Condensing (45 barg / 400 °C -> 0.08 bara) |
| **Plant Auxiliary Parasitic Load** | **1.35** | **MWe** | LNG Pumps, BFW Pumps, Seawater Pumps, Air/N2 |
| **Net Export Power to 110 kV Grid** | **31.65** | **MWe** | Via 45 MVA (uk 10%) 11/110 kV Step-Up Transformer (GSU — specified design-basis rating governs the design; auto-size figures are audit-only context, not the design basis) |
| **LNG Regasification Sendout Rate** | **5,220** | **kg/h** | 5.220 t/h (5.98 MMSCFD / 7,053 Sm³/h) |
| **Fuel Thermal Input (LHV / HHV)** | **71.44 / 79.11** | **MWth** | LHV = 49.27 MJ/kg, HHV = 54.56 MJ/kg |
| **Gross CCPP Efficiency (LHV)** | **46.19%** | **%** | Gross Heat Rate = 7793.5 kJ/kWh |
| **Net CCPP Efficiency (LHV)** | **44.3%** | **%** | Net Heat Rate = 8125.9 kJ/kWh |

## 2. Deliverable Document Register

| Doc Number | Title | Discipline | Rev | Status | Sheets |
|---|---|---|---|---|---|
| **CCPP-33MW-PR-BOD-001** | Process Basis of Design: 33.0 MWe LNG Regasification & CCPP | Process | 0 | IFR | 1 |
| **CCPP-33MW-PR-HMB-001** | Heat & Material Balance (H&MB) & 20-Stream Schedule | Process | 0 | IFR | 1 |
| **CCPP-33MW-PR-CHM-001** | Master Chemical, Catalyst, Adsorbent & Water Treatment Specification | Process/Chemical | 0 | IFR | 1 |
| **CCPP-33MW-PR-PID-100** | P&ID Sheet 1: Unit 100 LNG Unloading, Storage & BOG Recondensation | Process/Piping | 0 | IFR | 1 |
| **CCPP-33MW-PR-PID-200** | P&ID Sheet 2: Unit 200 HP LNG Pumping, ORV/SCV Regasification & Odorization | Process/Piping | 0 | IFR | 1 |
| **CCPP-33MW-PR-PID-300** | P&ID Sheet 3: Unit 300 GTG Fuel Gas Filtration, Superheating & Regulation | Process/Piping | 0 | IFR | 1 |
| **CCPP-33MW-PR-PID-400** | P&ID Sheet 4: Unit 400 Gas Turbine Generator (24.20 MWe) & HRSG with SCR | Process/Power | 0 | IFR | 1 |
| **CCPP-33MW-PR-PID-500** | P&ID Sheet 5: Unit 500 Steam Turbine Generator (8.80 MWe), Condenser & BFW | Process/Power | 0 | IFR | 1 |
| **CCPP-33MW-PR-PID-600** | P&ID Sheet 6: Unit 600 Plant Utilities, Seawater Cooling & Dual Flare | Process/Utilities | 0 | IFR | 1 |
| **CCPP-33MW-PI-LST-001** | Master Piping Line List Schedule (ASME B31.3 & ASME B31.1) | Piping | 0 | IFR | 1 |
| **CCPP-33MW-PI-SPC-001** | Piping Material Specifications (Classes 150L, 600L, 300FG, 600HS, 150LS, 600BFW, 150SW, 150FL) | Piping/Materials | 0 | IFR | 1 |
| **CCPP-33MW-ME-LST-001** | Master Equipment List & Civil Foundation Load Schedule (ACI 351.3R) | Mechanical/Civil | 0 | IFR | 1 |
| **CCPP-33MW-ME-DAT-001** | Equipment Datasheets (API 610, API 618, ISO 2314, API 612, TEMA, ASME VIII) | Mechanical | 0 | IFR | 14 |
| **CCPP-33MW-IN-VLV-001** | Master Valve Schedule & ISA-5.4 Instrument Loop Diagrams | Instrumentation | 0 | IFR | 4 |
| **CCPP-33MW-SF-CEM-001** | IEC 61511 Emergency Shutdown Cause & Effect Matrix & API 520 PSV Schedule | Process Safety | 0 | IFR | 2 |
| **CCPP-33MW-EL-SLD-001** | 11 kV / 110 kV Combined Cycle Electrical Single-Line Diagram & IEC 60909 Study | Electrical | 0 | IFR | 1 |
| **CCPP-33MW-PL-DWG-001** | Overall Site Plot Plan & NFPA 59A Separation Clearance Audit | Plant Layout | 0 | IFR | 1 |

## 3. Heat & Material Balance (20-Stream Schedule)

- **Stream ID namespaces (FIP-30)**: H&MB streams below are HMB-###; P&ID stream diamonds/lines are SN-###. Bare numbers repeat across the two documents for different streams, so always cite the prefixed ID.
- **Fuel Gas Mass Closure**: In = 5220.108 kg/h, Out = 5220.108 kg/h (Relative Error = 0)
- **GTG + HRSG Flue Gas Closure**: In = 262122.108 kg/h, Out = 262122.108 kg/h (Relative Error = 0)
- **Steam & BFW Cycle Closure**: In = 42826.7 kg/h, Out = 42826.7 kg/h (Relative Error = 0)

| Stream | Unit | Description | Phase | Temp (°C) | Press (barg) | Mass Flow (kg/h) | MW |
|---|---|---|---|---|---|---|---|
| **HMB-101** | U-100 | LNG Marine/Tanker Unloading to TK-1001A/B | Liquid (Cryo) | -162 | 0.25 | 5,220 | 17.501625500000003 |
| **HMB-102** | U-100 | Tank Boil-Off Gas (BOG) to K-1001 | Vapor (Cryo) | -145 | 0.22 | 468.75 | 16.15 |
| **HMB-103** | U-100 | Compressed BOG to Recondenser V-1002 | Vapor | -48 | 8.5 | 468.75 | 16.15 |
| **HMB-104** | U-100 | In-Tank Pump P-1001A Subcooled LNG Discharge | Liquid (Cryo) | -161.2 | 8.5 | 5,220 | 17.501625500000003 |
| **HMB-201** | U-200 | HP Booster Pump P-2001A Cryogenic LNG to ORV | Supercritical/Liquid | -159.5 | 38 | 5,220 | 17.501625500000003 |
| **HMB-202** | U-200 | ORV E-2001A Regasified Natural Gas Outlet | Vapor | 20 | 37 | 5,220 | 17.501625500000003 |
| **HMB-203** | U-200 | Odorized Natural Gas Sendout from M-2001 | Vapor | 20 | 36.5 | 5,220.108 | 17.501625500000003 |
| **HMB-301** | U-300 | Filtered Gas from Coalescer F-3001A | Vapor | 19.8 | 36.2 | 5,220.108 | 17.501625500000003 |
| **HMB-302** | U-300 | Superheated GTG Fuel Gas from E-3001 | Vapor | 57.2 | 35.8 | 5,220.108 | 17.501625500000003 |
| **HMB-303** | U-300 | Regulated Clean Fuel Gas to GT-4001 Skid | Vapor | 55 | 32 | 5,220.108 | 17.501625500000003 |
| **HMB-401** | U-400 | Filtered Ambient Combustion Air to GT-4001 | Gas | 32 | 0 | 256,860 | 28.85 |
| **HMB-402** | U-400 | GT-4001 Exhaust Flue Gas to HRSG-4001 | Gas | 542.1 | 0.025 | 262,080.108 | 28.42 |
| **HMB-403** | U-400 | Treated Stack Flue Gas at STK-4001 (<9 ppm NOx) | Gas | 118 | 0 | 262,122.108 | 28.41 |
| **HMB-404** | U-400 | HP Superheated Main Steam to ST-5001 | Steam | 400 | 45 | 35,487 | 18.015 |
| **HMB-405** | U-400 | LP Process & Pegging Steam to DA-5001 / E-3001 | Steam | 165 | 4.5 | 6,500 | 18.015 |
| **HMB-501** | U-500 | ST-5001 Wet Exhaust Steam to Condenser E-5001 | Two-Phase Steam | 41.5 | -0.933 | 35,487 | 18.015 |
| **HMB-502** | U-500 | Vacuum Condensate from P-5001A to Deaerator | Liquid | 42 | 4.5 | 35,487 | 18.015 |
| **HMB-503** | U-500 | High-Pressure Deaerated BFW from P-5002A to HRSG | Liquid | 108 | 55 | 42,826.7 | 18.015 |
| **HMB-601** | U-600 | Seawater Intake Supply from P-6001A/B | Liquid | 25 | 4.5 | 4,928,302.5 | 18.6 |
| **HMB-602** | U-600 | Demineralized Water Makeup from PKG-6002 | Liquid | 25 | 3.5 | 839.7 | 18.015 |

## 4. Chemical, Catalyst, Adsorbent & Water Treatment Inventory

| ID | Name | Formula | CAS | Unit | Equip Tag | Initial Charge (t) | Continuous (kg/h) |
|---|---|---|---|---|---|---|---|
| **CHEM-OD-01** | Tetrahydrothiophene (THT) Gas Odorant | C4H8S | 110-01-0 | Unit 200 - High-Pressure LNG Regasification & Sendout | PKG-2001 | 1.5 | 0.108 |
| **CHEM-HTF-01** | Inhibited Ethylene Glycol / Water Heat Transfer Fluid | C2H6O2 + H2O + Dipotassium Phosphate Inhibitor | 107-21-1 / 7732-18-5 / 7758-11-4 | Unit 200 - Backup / Trim LNG Vaporization Loop | E-2002 | 18 | 0 |
| **CAT-SCR-01** | SCR DeNOx Vanadia-Tungsta-Titania Honeycomb Catalyst | V2O5 - WO3 / TiO2 (Anatase) | 1314-62-1 / 1313-27-5 / 13463-67-7 | Unit 400 - Gas Turbine & Dual-Pressure HRSG | SCR-4001 | 8.5 | 0 |
| **CAT-CO-01** | Precious Metal CO / VOC Oxidation Catalyst | Pt - Pd / gamma-Al2O3 on Stainless Steel Foil | 7440-06-4 / 7440-05-3 / 1344-28-1 | Unit 400 - Gas Turbine & Dual-Pressure HRSG | HRSG-4001 | 2.2 | 0 |
| **CHEM-SCR-02** | Aqueous Ammonia Solution (19 wt% NH3) | NH4OH (NH3 in H2O) | 1336-21-6 | Unit 400 - HRSG SCR DeNOx Injection System | PKG-4001 | 15 | 42 |
| **ADS-IA-01** | Activated Alumina Desiccant (Instrument Air Dryer) | gamma-Al2O3 | 1344-28-1 | Unit 600 - Plant Utilities & Air/N2 Package | PKG-6003 | 3.2 | 0 |
| **ADS-N2-01** | Carbon Molecular Sieve (CMS-3A) | C (Microporous Activated Carbon) | 7440-44-0 | Unit 600 - Plant Utilities & Air/N2 Package | PKG-6003 | 4.8 | 0 |
| **CHEM-BFW-01** | Diethylhydroxylamine (DEHA) Volatile Oxygen Scavenger | (C2H5)2NOH | 3710-84-7 | Unit 500 - Steam Turbine & Deaerator/BFW System | DA-5001 | 0.4 | 0.0032 |
| **CHEM-BFW-02** | Neutralizing Amine Blend (Morpholine / Cyclohexylamine) | C4H9NO + C6H13N | 110-91-8 / 108-91-8 | Unit 500 - Condensate & Boiler Feedwater Conditioning | DA-5001 | 1.2 | 0.197 |
| **CHEM-BFW-03** | Trisodium Phosphate (HRSG Drum Internal Treatment) | Na3PO4 . 12H2O | 7601-54-9 | Unit 400 - HRSG HP/LP Steam Drums | HRSG-4001 | 1 | 0.15 |
| **CHEM-CW-01** | Sodium Hypochlorite (In-Situ Seawater Electrochlorination) | NaOCl | 7681-52-9 | Unit 600 - Seawater Cooling & ORV Intake | PKG-6001 | 0.5 | 7.2 |
| **CHEM-RO-01** | SWRO Antiscalant & Sodium Metabisulfite Dechlorinator | C7H21NO9P3 (ATMP) + Na2S2O5 | 6419-19-8 / 7681-57-4 | Unit 600 - Demineralized Water Treatment Plant | PKG-6002 | 0.8 | 0.045 |
| **CHEM-LUB-01** | Synthetic Turbine Lube & Electro-Hydraulic Control Oil (ISO VG 32) | Hydrogenated Decene Oligomers (PAO) + Triaryl Phosphate EHC Fluid | 68037-01-4 | Unit 400 / Unit 500 - GTG & STG Rotating Machinery | GT-4001 / ST-5001 | 14.5 | 0 |

## 5. Master Equipment & Civil Foundation Summary

- **Total Tagged Equipment**: 39 items | **Dry Weight**: 2236.8 t | **Operating Weight**: 7023 t | **Concrete Volume**: 2960.2 m³

| Tag | Unit | Service | Category | Dimensions | Dry (kg) | Oper (kg) | Driver (kW) | Material |
|---|---|---|---|---|---|---|---|---|
| **LA-1001** | U-100 | Cryogenic Articulated Marine Unloading Arm (PERC) | Cryogenic Unloading Arm | 6500 L x 2200 W x 9500 H mm | 14,500 | 16,200 | 11 | ASTM A312 TP316L / Swivel Joints |
| **TK-1001A** | U-100 | Cryogenic LNG Storage Tank A (5,000 m3, 9% Ni) | Cryogenic LNG Tank A (5,000 m3) | OD 22000 x 18500 H mm | 680,000 | 2,930,000 | 0 | 9% Nickel Steel ASTM A553 Type I / Perlite |
| **TK-1001B** | U-100 | Cryogenic LNG Storage Tank B (5,000 m3, 9% Ni) | Cryogenic LNG Tank B (5,000 m3) | OD 22000 x 18500 H mm | 680,000 | 2,930,000 | 0 | 9% Nickel Steel ASTM A553 Type I / Perlite |
| **K-1001** | U-100 | Cryogenic BOG Compressor (API 618, 8.5 barg) | Cryogenic BOG Compressor (API 618) | 4200 L x 2600 W x 2400 H mm | 8,500 | 9,100 | 110 | ASTM A351 CF8M (SS316L) Non-Lube Cylinder |
| **P-1001A** | U-100 | In-Tank Submerged Cryogenic Pump A (Duty, 8.5 barg) | In-Tank Cryogenic Pump A (API 610 VS6) | 1200 L x 1200 W x 5200 H mm | 2,800 | 3,200 | 75 | SS316L / Al 356-T6 Impeller |
| **P-1001B** | U-100 | In-Tank Submerged Cryogenic Pump B (Standby, 8.5 barg) | In-Tank Cryogenic Pump B (API 610 VS6) | 1200 L x 1200 W x 5200 H mm | 2,800 | 3,200 | 75 | SS316L / Al 356-T6 Impeller |
| **V-1002** | U-100 | Cryogenic Packed BOG Recondenser Vessel | Cryogenic BOG Recondenser Vessel | OD 1400 x 4800 H mm | 6,400 | 9,800 | 0 | ASTM A240 TP304L / 316L Structured Packing |
| **P-2001A** | U-200 | HP Cryogenic LNG Booster Pump A (Duty, 38 barg) | HP Cryogenic Booster Pump A (API 610 VS6) | 1600 L x 1400 W x 4800 H mm | 4,600 | 5,200 | 132 | ASTM A351 CF3M (SS316L) Multistage Pot |
| **P-2001B** | U-200 | HP Cryogenic LNG Booster Pump B (Standby, 38 barg) | HP Cryogenic Booster Pump B (API 610 VS6) | 1600 L x 1400 W x 4800 H mm | 4,600 | 5,200 | 132 | ASTM A351 CF3M (SS316L) Multistage Pot |
| **E-2001A** | U-200 | Open Rack Vaporizer A (Duty, Al Star-Fin) | Open Rack Vaporizer A (Duty, 1.24 MWth) | 4800 L x 2200 W x 4500 H mm | 14,000 | 21,000 | 0 | Extruded Aluminum A3003 with Al-Zn Sacrificial Clad |
| **E-2001B** | U-200 | Open Rack Vaporizer B (Standby, Al Star-Fin) | Open Rack Vaporizer B (Standby, 1.24 MWth) | 4800 L x 2200 W x 4500 H mm | 14,000 | 21,000 | 0 | Extruded Aluminum A3003 with Al-Zn Sacrificial Clad |
| **E-2002** | U-200 | Water-Glycol / Submerged Combustion Backup Vaporizer | Water-Glycol / SCV Backup Vaporizer (1.24 MWth) | 5200 L x 2600 W x 3400 H mm | 16,500 | 34,500 | 22 | ASTM A312 TP316L Tube Coil in Heated Bath |
| **PKG-2001** | U-200 | THT Odorant Injection Package (15.3 mg/Nm3 ISO 13734) | THT Odorant Injection Skid (ISO 13734) | 2400 L x 1600 W x 2200 H mm | 2,100 | 3,600 | 2.2 | ASTM A312 TP316L / API 675 Diaphragm Metering |
| **M-2001** | U-200 | Regasified Gas Custody Ultrasonic Metering Skid | Fiscal Ultrasonic Gas Metering Skid | 5500 L x 2200 W x 2400 H mm | 6,800 | 7,400 | 2 | ASTM A333 Gr 6 / 4-Chord AGA-9 Ultrasonic |
| **F-3001A** | U-300 | Coalescing Filter Separator A (Duty, 0.3 um) | Coalescing Filter Separator A (Duty) | OD 900 x 2800 H mm | 3,400 | 3,900 | 0 | ASTM A516 Gr 70 / SS316L 0.3 um Coalescer |
| **F-3001B** | U-300 | Coalescing Filter Separator B (Standby, 0.3 um) | Coalescing Filter Separator B (Standby) | OD 900 x 2800 H mm | 3,400 | 3,900 | 0 | ASTM A516 Gr 70 / SS316L 0.3 um Coalescer |
| **E-3001** | U-300 | Fuel Gas Performance Superheater | Fuel Gas Performance Superheater (160.1 kWth) | OD 750 x 3800 L x 1600 H mm | 4,200 | 5,600 | 0 | TEMA BEU / ASTM A312 TP316L U-Tube Bundle |
| **V-3001** | U-300 | GTG Fuel Gas Final Knockout Scrubber (SS316L) | GTG Fuel Gas Final Knockout Scrubber | OD 1100 x 3200 H mm | 4,800 | 5,400 | 0 | ASTM A240 TP316L / Vane + Demister Pad |
| **M-3001** | U-300 | GTG Fuel Gas Coriolis Mass Flow Meter Skid | GTG Fuel Gas Coriolis Mass Meter Skid | 3600 L x 1600 W x 2000 H mm | 3,200 | 3,500 | 1 | ASTM A312 TP316L Dual-Tube Coriolis |
| **F-4001** | U-400 | GT Pulse-Cleaned Self-Cleaning Air Intake Filter House | GT Pulse-Cleaned Air Intake Filter House | 8500 L x 6200 W x 7500 H mm | 38,000 | 42,000 | 22 | SS316L Marine Hood + F9/E12 HEPA Cartridges |
| **GT-4001** | U-400 | Gas Turbine Generator (LM2500+G4 DLE, 24.20 MWe, 11 kV) | Gas Turbine Generator (LM2500+G4 DLE, 24.20 MWe) | 14500 L x 4800 W x 4600 H mm | 115,000 | 122,000 | 24200 | Inconel 718 / Rene 80 Hot Section / Acoustic Enclosure |
| **HRSG-4001** | U-400 | Dual-Pressure Unfired HRSG (35.49 t/h HP, 6.5 t/h LP) | Dual-Pressure Unfired HRSG (33.68 MWth) | 22000 L x 7200 W x 16500 H mm | 285,000 | 395,000 | 0 | ASTM A335 P11 HP Superheater / A106B Finned Tubes |
| **SCR-4001** | U-400 | SCR DeNOx & CO Catalyst Module (V2O5-WO3/TiO2) | SCR DeNOx & CO Oxidation Catalyst Module | 4500 L x 6800 W x 8200 H mm | 32,000 | 43,000 | 0 | V2O5-WO3/TiO2 + Pt-Pd/Al2O3 in Corten/SS Casing |
| **STK-4001** | U-400 | HRSG Exhaust Stack with CEMS (118 °C, 35 m H) | HRSG Exhaust Stack with CEMS (35 m H) | OD 2600 x 35000 H mm | 48,000 | 51,000 | 3 | ASTM A240 TP409 / Corten Steel with Silencer |
| **PKG-4001** | U-400 | 19 wt% Aqueous Ammonia SCR Dosing Skid (42 kg/h) | Aqueous Ammonia 19 wt% SCR Dosing Skid | 3800 L x 2200 W x 2600 H mm | 4,500 | 19,500 | 18 | ASTM A240 TP304L Tank + Dilution Air Vaporizer |
| **ST-5001** | U-500 | Condensing Steam Turbine Generator (API 612, 8.80 MWe, 11 kV) | Condensing Steam Turbine Generator (API 612, 8.80 MWe) | 9800 L x 4200 W x 3800 H mm | 68,000 | 74,000 | 8800 | Cr-Mo-V Rotor / ASTM A217 WC6 High-Press Casing |
| **E-5001** | U-500 | Vacuum Surface Condenser (0.08 bara, Ti Gr 2 Tubes) | Vacuum Surface Condenser (20.8 MWth, 0.08 bara) | 7500 L x 3400 W x 4200 H mm | 42,000 | 78,000 | 0 | A516-70 Shell / Titanium Grade 2 Seal-Welded Tubes |
| **P-5001A** | U-500 | Condensate Extraction Pump A (Duty, API 610 VS6) | Condensate Extraction Pump A (API 610 VS6) | 1200 L x 1200 W x 3400 H mm | 2,100 | 2,600 | 37 | ASTM A351 CF8M (SS316) Can Pump |
| **P-5001B** | U-500 | Condensate Extraction Pump B (Standby, API 610 VS6) | Condensate Extraction Pump B (API 610 VS6) | 1200 L x 1200 W x 3400 H mm | 2,100 | 2,600 | 37 | ASTM A351 CF8M (SS316) Can Pump |
| **DA-5001** | U-500 | Spray-Tray Deaerator & BFW Storage Tank (105 °C, <7 ppb O2) | Spray-Tray Deaerator & BFW Storage Tank (25 m3) | OD 2400 x 7200 L x 4800 H mm | 16,500 | 41,500 | 0 | ASTM A516 Gr 70 + SS316L Spray/Tray Internals |
| **P-5002A** | U-500 | HP Multistage Boiler Feedwater Pump A (Duty, 55 barg) | HP Boiler Feedwater Pump A (API 610 BB3, 55 barg) | 3200 L x 1500 W x 1600 H mm | 4,800 | 5,300 | 185 | ASTM A487 Gr CA6NM (12% Cr) Multistage Split |
| **P-5002B** | U-500 | HP Multistage Boiler Feedwater Pump B (Standby, 55 barg) | HP Boiler Feedwater Pump B (API 610 BB3, 55 barg) | 3200 L x 1500 W x 1600 H mm | 4,800 | 5,300 | 185 | ASTM A487 Gr CA6NM (12% Cr) Multistage Split |
| **P-6001A** | U-600 | Seawater Cooling & ORV Supply Pump A (Duty, 4808.1 m3/h) | Seawater Cooling Pump A (API 610 VS1, 4808.1 m3/h) | 2200 L x 1800 W x 6800 H mm | 9,500 | 12,500 | 560 | 25% Cr Super Duplex SS (UNS S32750) |
| **P-6001B** | U-600 | Seawater Cooling & ORV Supply Pump B (Standby, 4808.1 m3/h) | Seawater Cooling Pump B (API 610 VS1, 4808.1 m3/h) | 2200 L x 1800 W x 6800 H mm | 9,500 | 12,500 | 560 | 25% Cr Super Duplex SS (UNS S32750) |
| **PKG-6001** | U-600 | Electrochlorination NaOCl Dosing Package (1.5 ppm) | Seawater Electrochlorination Dosing Skid | 4500 L x 2400 W x 2600 H mm | 5,400 | 7,800 | 45 | DSA Titanium Anodes / PVDF Piping |
| **PKG-6002** | U-600 | SWRO & Mixed-Bed Demineralized Water Skid (5 m3/h) | SWRO & Mixed-Bed Demin Water Plant (5 m3/h) | 6500 L x 3200 W x 2800 H mm | 9,200 | 14,500 | 30 | Super Duplex HP Piping / FRP Vessels |
| **V-6001** | U-600 | Cold Dry Flare Knockout Drum (SS304L, -162 °C) | Cold Dry Cryogenic Flare KO Drum | OD 1800 x 5200 L x 2800 H mm | 9,800 | 14,200 | 0 | ASTM A240 TP304L Cryogenic SS (-162 °C) |
| **FL-6001** | U-600 | Cold Dry Cryogenic Flare Stack (API 521, SS304L Tip) | Cold Dry Cryogenic Flare Stack (API 521, 45 m) | OD 900 x 45000 H mm | 28,000 | 30,000 | 0 | ASTM A312 TP304L Riser / Incoloy 800H Tip |
| **FL-6002** | U-600 | Warm Fuel Gas Flare Stack (API 521, Carbon Steel) | Warm Fuel Gas Flare Stack (API 521, 45 m) | OD 900 x 45000 H mm | 26,000 | 28,000 | 0 | Carbon Steel Riser / SS316Sonic Tip |

## 6. API 520 / API 521 / ASME Sec I Safety Relief Valve Schedule

| PSV Tag | Unit | Service | Set Press (barg) | Temp (°C) | Rate (kg/h) | Required Area (mm²) | Orifice | Destination |
|---|---|---|---|---|---|---|---|---|
| **PSV-1001** | U-100 | LNG Storage Tank TK-1001A/B Rollover & Fire Case Vapor Relief | 3.5 | -158 | 8,500 | 1636.8 | L (1841 mm2) | Cold Dry Flare FL-6001 (SS304L Cryogenic Header) |
| **PSV-2001** | U-200 | Open Rack Vaporizer E-2001A/B Blocked Outlet Thermal Expansion | 40.4 | -120 | 6,500 | 130.9 | F (198 mm2) | Cold Dry Flare FL-6001 (SS304L Cryogenic Header) |
| **PSV-3001** | U-300 | GTG Fuel Gas Conditioning Scrubber V-3001 Blocked Outlet / PCV-3001 Fail-Open | 40.9 | 55 | 6,200 | 218.9 | G (325 mm2) | Warm Fuel Gas Flare FL-6002 (Carbon Steel Header) |
| **PSV-4001** | U-400 | HRSG-4001 High-Pressure Steam Drum Overpressure (ASME Section I) | 50 | 405 | 36,945.4 | 1627.4 | L (1841 mm2) | Atmospheric Steam Vent Stack with Acoustic Silencer |
| **PSV-5001** | U-500 | Deaerator DA-5001 LP Pegging Steam Regulator Fail-Open | 3.5 | 148 | 7,030.4 | 2669.7 | N (2800 mm2) | Atmospheric Safe Roof Steam Vent |

## 7. Electrical IEC 60909 Short-Circuit & Plot Plan Clearances

| Busbar | Nominal kV | Ik'' (kA) | Peak ip (kA) | Breaking Ib (kA) | Short-Circuit MVA |
|---|---|---|---|---|---|
| **BUS-110KV** | 110 | 13.26 | 32.76 | 11.14 | 2526.2 |
| **BUS-11KV** | 11 | 40.14 | 107.06 | 33.78 | 764.8 |
| **BUS-6.6KV** | 6.6 | 4.3 | 9.89 | 4.3 | 49.2 |
| **BUS-400V** | 0.4 | 50.1 | 112.23 | 50.1 | 34.7 |

- **GSU Rating Design Basis (FIP-30)**: the specified **45 MVA ONAN (uk 10%)** rating governs the design and the IEC 60909 fault study above; the generic auto-sizer figures (50 MVA ONAN / 66.5 MVA ONAF / uk 12.5%) are audit-only context, not the design basis.

- **NFPA 59A / API 521 Plot Plan Audit**: 28 unit pairs evaluated, **0 violations** (Tank-to-Boundary = 230 m).
