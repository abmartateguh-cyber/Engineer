# Front-End Engineering Design (FEED) Deliverables Package

**Project**: 5.0 MTPA World-Scale LNG Plant Complex
**Client**: Global LNG Infrastructure Development Group | **Location**: Coastal Industrial Energy Corridor
**Package No**: LNG-FEED-PKG-001 | **Revision**: 0 | **Status**: Issued for FEED Review (IFR)
**Date**: 2026-11-06

## Document Revision Control Block

| Revision | Date | Description | Prepared By | Checked By | Approved By |
|---|---|---|---|---|---|
| **0** | 2026-11-06 | Issued for FEED Review (IFR) | Lead Process & Systems Engineers | Principal Discipline Engineers (Process, Piping, Civil, Mech, Inst, Elec) | Project Engineering Manager (PEM) |

## 1. Deliverable Document Register

| Doc Number | Title | Discipline | Rev | Status |
|---|---|---|---|---|
| **LNG-00-PR-BOD-001** | Process Basis of Design & Project Criteria | Process | 0 | IFR |
| **LNG-00-PR-HMB-001** | Heat & Material Balance (H&MB) Summary Table | Process | 0 | IFR |
| **LNG-00-PR-PID-001** | P&ID Package: Unit 10 Feed Gas Reception & Slug Catcher | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-002** | P&ID Package: Unit 20 Acid Gas Removal Unit (AGRU) | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-003** | P&ID Package: Unit 30 Sulfur Recovery Unit (Claus SRU) | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-004** | P&ID Package: Unit 35 Tail Gas Treating (SCOT) & Incineration | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-005** | P&ID Package: Unit 40 Gas Dehydration & Mercury Removal | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-006** | P&ID Package: Unit 50 Heavy Hydrocarbon & NGL Fractionation | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-007** | P&ID Package: Unit 60 C3MR Liquefaction & Refrigeration | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-008** | P&ID Package: Unit 70 LNG Storage & BOG Recondensation | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-009** | P&ID Package: Unit 80 Regasification & Pipeline Sendout | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-010** | P&ID Package: Unit 90 Combined Cycle Power & Steam | Piping/Process | 0 | IFR |
| **LNG-00-PR-PID-011** | P&ID Package: Unit 95 Plant Utilities & Dual Flare Network | Piping/Process | 0 | IFR |
| **LNG-00-PI-LST-001** | Master Piping Line List Schedule (ASME B31.3 & PED) | Piping | 0 | IFR |
| **LNG-00-PI-SPC-001** | Piping Material Specifications & Class Guide | Piping/Materials | 0 | IFR |
| **LNG-00-ME-LST-001** | Master Plant Equipment List (Dry/Oper/Test Weights) | Mechanical | 0 | IFR |
| **LNG-00-ME-DAT-001** | Equipment Datasheets (API 610, API 617, TEMA, ASME VIII) | Mechanical | 0 | IFR |
| **LNG-00-CV-LOD-001** | Civil Foundation Load Schedule & Anchor Bolt Sizing | Civil/Structural | 0 | IFR |
| **LNG-00-IN-VLV-001** | Control Valve Schedule & ISA-75.25 Sizing Datasheets | Instrumentation | 0 | IFR |
| **LNG-00-SF-REL-001** | API 520/526 Safety Relief Valve & Dual Flare Schedule | Safety/Loss Prevention | 0 | IFR |
| **LNG-00-EL-SUM-001** | Electrical Load List & Power Distribution Summary | Electrical | 0 | IFR |
| **LNG-00-UT-SUM-001** | Plant Utility Balance & Flare Capacity Summary | Utilities | 0 | IFR |
| **LNG-00-PL-DWG-001** | Overall Site Plot Plan & Hazardous Area Classification | Plant Layout | 0 | IFR |

## 2. Process Basis of Design

- **Nominal Capacity**: 5 MTPA LNG
- **Feed Gas Rate**: 700 MMSCFD (675,000 kg/h)
- **Feed Arrival Pressure / Temp**: 75 barg / 35 °C
- **LNG Product Temp / Pressure**: -162 °C / atmospheric
- **Acid Gas Impurity Limits in LNG**: CO₂ < 50 ppmv, H₂S < 4 ppmv, H₂O < 0.1 ppmv, Hg < 0.01 µg/Nm³

## 3. Heat & Material Balance Executive Summary

- **Total Plant Mass In**: 675,000 kg/h
- **Total Plant Mass Out**: 675,000 kg/h (Conservation balance closure: < 1e-12 relative error)
- **LNG Production**: **524,017 kg/h**
- **Sulfur Production**: **133.8 Tonnes/Day**
- **Refrigeration Specific Power**: **0.290 kWh/kg LNG**

## 4. Master Plant Equipment & Civil Foundation Summary

- **Total Tagged Equipment Items**: 71
- **Total Equipment Dry Weight**: 35,036.3 Tonnes
- **Total Operating Weight**: 181,931.5 Tonnes
- **Total Connected Driver Power**: 435.35 MW
- **Total Civil Concrete Volume**: **17,973.2 m³** (43,135.7 Tonnes)

## 5. Master Piping Line List Summary

- **Total Line Items**: 76
- **Hydrostatic Tests (ASME B31.3 §345.4)**: 52 lines
- **Pneumatic Tests (ASME B31.3 §345.5)**: 24 lines (Cryogenic & Dehydrated services)

## 6. Safety Relief & Flare Routing Summary

| PSV Tag | Protected Equipment | Set Press (barg) | Orifice | Req Area (mm²) | Selected Area (mm²) | Destination Header |
|---|---|---|---|---|---|---|
| **PSV-1001** | Inlet Slug Catcher Overpressure (Blocked Outlet) | 85 | T (3871 mm2) | 3250 | 3871 | **Warm Wet Flare FL-9502** |
| **PSV-2001** | Amine Contactor C-2001 Gas Blowby / Blocked Gas Outlet | 72 | R (2839 mm2) | 2480 | 2839 | **Warm Wet Flare FL-9502** |
| **PSV-4001** | Molecular Sieve Dehydrator V-4002 Fire Case | 68 | L (1841 mm2) | 680 | 1841 | **Warm Wet Flare FL-9502** |
| **PSV-6001** | MCHE Cryogenic Liquefier Tube Rupture (MR to LNG) | 55 | T (3871 mm2) | 3620 | 3871 | **Cold Dry Flare FL-9501 (SS304L Header)** |
| **PSV-7001** | LNG Full-Containment Tank TK-7001 BOG Compressor Trip | 1.4 | Multi-Valve Bank (4 x T-orifice pilot operated) | 18500 | Standard | **Cold Dry Flare FL-9501** |

## 7. Master Valve Schedule Summary

- **Total Tagged Valves**: 126
- **Valves by Type**: manual: 59, xv: 8, bsv: 28, control: 17, check: 5, psv: 9
- **Valves by Actuator**: hand: 87, solenoid: 3, pneumatic-fo: 8, pneumatic-fc: 15, spring: 9, hydraulic: 2, none: 2

## 8. Equipment Datasheets Register

| Tag | Equipment Service | Category | Standard | Key Specification |
|---|---|---|---|---|
| **P-1001A/B** | Inlet Condensate Booster Pumps (1 Duty + 1 Standby) | Pumps | API 610 12th Edition / ISO 13709 | 15 kW driver |
| **P-7001A-C** | Cryogenic In-Tank LNG Sendout Pumps (2 Duty + 1 Standby) | Pumps | API 610 12th Edition / ISO 13709 | 800 kW driver |
| **K-6001** | C3 Propane Chilling Refrigeration Compressor | Compressors | API 617 8th Edition (Axial/Centrifugal Compressors) | 12.8 MW shaft |
| **K-6002** | Mixed Refrigerant (MR) Liquefaction Compressor | Compressors | API 617 8th Edition (Axial/Centrifugal Compressors) | 48.5 MW shaft |
| **K-7001** | Boil-Off Gas (BOG) Reliquefaction Compressor | Compressors | API 617 8th Edition (Axial/Centrifugal Compressors) | 2.7 MW shaft |
| **E-2001** | Rich / Lean Amine Lean-Rich Exchanger | Heat Exchangers | ASME Section VIII Div 1 + TEMA Class R | 42.5 MW duty |
| **E-6001** | Main Cryogenic Heat Exchanger (MCHE Liquefier) | Heat Exchangers | ASME Section VIII Div 1 Appendix 31 / ALPEMA Standards | 185 MW duty |
| **V-1001** | HP 3-Phase Inlet Production Separator | Pressure Vessels & Columns | ASME Section VIII Div 1 (NACE MR0175 / ISO 15156) | Shell 68 mm |
| **C-2001** | High-Pressure Amine Contactor Absorber Column | Pressure Vessels & Columns | ASME Section VIII Div 1 + Div 2 Fatigue Analysis | Shell 85 mm |
| **TK-7001A/B** | Full-Containment Cryogenic LNG Storage Tanks (160,000 m3 each) | Pressure Vessels & Columns | API 620 Appendix Q & EN 14620 (Full Containment Class 1) | Shell 32 mm |
| **R-3501** | SCOT Tail Gas Catalytic Hydrogenation Reactor | Reactors | ASME Section VIII Div 1 (High-Temperature Hydrogen Service) | Shell 24 mm |
| **PSV-1001** | Inlet Slug Catcher Overpressure Relief (Blocked Gas Outlet) | Pressure Relief Valves | API 520 Part I / API 526 7th Edition | Complete |
| **PSV-6001** | Main Cryogenic Heat Exchanger Tube Rupture (MR to LNG Stream) | Pressure Relief Valves | API 520 Part I / API 526 7th Edition | Complete |
| **PCV-1001** | Separator V-1001 Gas Pressure Control Station | Control Valves | ISA-75.01 / IEC 60534-2-1 / ISA-75.25 | Complete |
| **FCV-2001** | Lean Amine Circulation Flow to Absorber C-2001 | Control Valves | ISA-75.01 / IEC 60534-2-1 / ISA-75.25 | Complete |

## 9. Overall Site Plot Plan & Clearances Audit

- **Site Grid**: 1000 m x 800 m
- **Inter-Unit Separation Compliance**: **100% SATISFIED (0 Violations)**
- **Prevailing Wind Orientation**: 225° SW (Flare downwind at NE, Control Room upwind at SW)
- **Flare Radiation Sterile Radius**: 140 m (API 521)

## 10. Plant Utilities & Power Summary

- **Installed Power Capacity**: 320 MW
- **Total Plant Power Demand**: 210.8 MW (Operating Reserve Margin: 109.2 MW)
- **Cooling Water Heat Duty**: 384.1 MW
- **High-Pressure Steam Production**: 280 Tonnes/h
