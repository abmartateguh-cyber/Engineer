<!-- claims:evidence:ISO-2314,API-612,ASME-B31.3,ASME-B31.1,API-520,API-521,ISA-5.1,ISA-5.4,IEC-61511,IEC-60909,IAPWS-IF97,NFPA-59A -->
# Full Engineering Specification & FEED Plan: 33.0 MWe LNG Regasification & Combined Cycle Power Plant (CCPP)

- **Package Code**: `LNG-CCPP-33MW-FEED-001`
- **Plant Configuration**: Small-Scale LNG Receiving, Cryogenic Storage ($2 \times 5{,}000\text{ m}^3$), High-Pressure ORV/SCV Regasification, Fuel Gas Dew-Point Conditioning & $1 \times 1 \times 1$ Multi-Shaft Combined Cycle Power Block (`GT-4001` $24.20\text{ MWe}$ + `HRSG-4001` $33.68\text{ MW}_{\text{th}}$ + `ST-5001` $8.80\text{ MWe}$)
- **Gross Electrical Power Output**: **$33.00\text{ MWe}$** ($24.20\text{ MWe}$ Gas Turbine + $8.80\text{ MWe}$ Steam Turbine at $11.0\text{ kV}$, $50\text{ Hz}$)
- **Net Export Power to $110\text{ kV}$ Grid**: **$31.65\text{ MWe}$** (after $1.35\text{ MWe}$ running plant auxiliary load calculated via `ElectricalLoadList`)
- **Gross / Net Combined Cycle Efficiency (LHV)**: **$46.19\%$ Gross** ($7{,}793.5\text{ kJ/kWh}$) / **$44.30\%$ Net** ($8{,}125.9\text{ kJ/kWh}$ at $\text{LHV} = 49.27\text{ MJ/kg}$, $71.44\text{ MW}_{\text{th}}$)
- **Source Modules**:
  - [`src/core/plant/lng/lng_ccpp_33mw_design_basis.json`](../src/core/plant/lng/lng_ccpp_33mw_design_basis.json)
  - [`src/core/plant/lng/lng_ccpp_33mw_chemical_catalog.json`](../src/core/plant/lng/lng_ccpp_33mw_chemical_catalog.json)
  - [`src/core/plant/lng/lng_ccpp_33mw_piping_spec.json`](../src/core/plant/lng/lng_ccpp_33mw_piping_spec.json)
  - [`src/core/plant/lng/lng_ccpp_33mw_engine.js`](../src/core/plant/lng/lng_ccpp_33mw_engine.js)
  - [`src/core/plant/lng/lng_ccpp_33mw_feed_compiler.js`](../src/core/plant/lng/lng_ccpp_33mw_feed_compiler.js)
  - [`output/lng_ccpp_33mw_feed/FEED_PACKAGE_DOSSIER.md`](../output/lng_ccpp_33mw_feed/FEED_PACKAGE_DOSSIER.md)

---

## 1. Executive Summary & System Architecture

The **33.0 MWe LNG-to-Power Regasification & Combined Cycle Power Plant (CCPP)** is divided into six integrated process, power, and utility units (`U-100` through `U-600`), each backed by an ISA-5.1 / ISO 10628 multi-sheet P&ID drawing (and registered in `PIDEngine.createStudioPackage('lng_ccpp_33mw')`):

| Unit ID | Unit Name | P&ID Drawing | Primary Engineering Function |
|---|---|---|---|
| **U-100** | LNG Unloading, Cryogenic Storage & BOG Recondensation | `PID_SHEET_01_UNIT100.svg` | Receives LNG at $-162.0\ ^\circ\text{C}$ via articulated arm `LA-1001` into $2 \times 5{,}000\text{ m}^3$ 9% Ni tanks `TK-1001A/B` ($35.9\text{ days}$ full-load autonomy); compresses $468.75\text{ kg/h}$ BOG in `K-1001` and recondenses $100\%$ in `V-1002` against subcooled LNG from submerged VS6 pumps `P-1001A/B`. |
| **U-200** | High-Pressure LNG Pumping, ORV/SCV Regasification & Odorization | `PID_SHEET_02_UNIT200.svg` | Boosts subcooled LNG to $38.0\text{ barg}$ via `P-2001A/B`; vaporizes $5{,}220\text{ kg/h}$ ($5.98\text{ MMSCFD}$ / $7{,}053\text{ Sm}^3\text{/h}$) LNG from $-159.5\ ^\circ\text{C}$ to $+20.0\ ^\circ\text{C}$ in seawater-heated Open Rack Vaporizers `E-2001A/B` ($1.24\text{ MW}_{\text{th}}$) with backup Water-Glycol/SCV `E-2002` ($1.24\text{ MW}_{\text{th}}$); injects $15.3\text{ mg/Sm}^3$ THT odorant (`PKG-2001`) and meters sendout (`M-2001`). |
| **U-300** | GTG Fuel Gas Filtration, Superheating & Regulation | `PID_SHEET_03_UNIT300.svg` | Removes $\ge 0.3\ \mu\text{m}$ aerosols/solids ($99.98\%$) in duplex coalescers `F-3001A/B`; heats fuel gas in LP-steam superheater `E-3001` ($160.1\text{ kW}_{\text{th}}$) to $57.2\ ^\circ\text{C}$; regulates pressure via `PCV-3001` to $32.0\text{ barg}$ at $55.0\ ^\circ\text{C}$ ($62.4\ ^\circ\text{C}$ superheat above $-7.4\ ^\circ\text{C}$ HCDP) through stainless steel scrubber `V-3001` and Coriolis meter `M-3001`. |
| **U-400** | Gas Turbine Generator ($24.20\text{ MWe}$) & Dual-Pressure HRSG with SCR | `PID_SHEET_04_UNIT400.svg` | Aeroderivative `GT-4001` (GE LM2500+G4 DLE class derated to $32\ ^\circ\text{C}$ coastal ambient) generates **$24.20\text{ MWe}$** at $11.0\text{ kV}$; exhaust ($262.08\text{ t/h}$ at $542.1\ ^\circ\text{C}$) enters dual-pressure unfired `HRSG-4001` ($33.68\text{ MW}_{\text{th}}$) producing $35.487\text{ t/h}$ HP steam ($45.0\text{ barg}$, $400.0\ ^\circ\text{C}$) and $6.5\text{ t/h}$ LP steam ($4.5\text{ barg}$, $165.0\ ^\circ\text{C}$) with `SCR-4001` DeNOx ($<9\text{ ppmvd }\text{NO}_x$). |
| **U-500** | Steam Turbine Generator ($8.80\text{ MWe}$), Surface Condenser & BFW | `PID_SHEET_05_UNIT500.svg` | API 612 condensing turbine `ST-5001` expands HP steam to $0.080\text{ bara}$ vacuum ($-0.933\text{ barg}$, $41.5\ ^\circ\text{C}$, $12.0\%$ exhaust moisture $\le 12\%$ API 612 limit per IAPWS-IF97), generating **$8.80\text{ MWe}$** (**$33.00\text{ MWe}$ CCPP total**); Titanium surface condenser `E-5001` ($20.8\text{ MW}_{\text{th}}$ at $35.487\text{ t/h}$ turbine throttle), condensate pumps `P-5001A/B`, spray-tray deaerator `DA-5001` ($105\ ^\circ\text{C}$, $<7\text{ ppb }\text{O}_2$), and HP BFW pumps `P-5002A/B` ($55.0\text{ barg}$) close the Rankine loop. |
| **U-600** | Plant Utilities, Seawater Cooling, Demin Water & Dual Flare | `PID_SHEET_06_UNIT600.svg` | Super Duplex seawater pumps `P-6001A/B` ($4{,}808.1\text{ m}^3\text{/h}$) with electrochlorination `PKG-6001`; SWRO/Mixed-Bed demin plant `PKG-6002` ($839.7\text{ kg/h}$ normal HRSG blowdown makeup, $860\text{ kg/h}$ design demand); Instrument Air / PSA $\text{N}_2$ `PKG-6003`; API 521 Cold Dry Cryogenic Flare `V-6001`/`FL-6001` (SS304L) and Warm Fuel Gas Flare `FL-6002`. |

---

## 2. Rigorous Heat & Material Balance (H&MB) & Conservation Closure

### 2.1 Coupled Subsystem Mass Balance Verification
1. **LNG Regasification & Fuel Gas Train (`U-100` $\to$ `U-200` $\to$ `U-300`)**:
   $$\dot{m}_{\text{LNG,in}} + \dot{m}_{\text{THT,in}} = 5{,}220.000\text{ kg/h} + 0.108\text{ kg/h} = 5{,}220.108\text{ kg/h} = \dot{m}_{\text{Fuel,out}} \quad (\varepsilon_{\text{rel}} = 0.0 < 10^{-15})$$
2. **GTG Combustor & HRSG Flue Gas Train (`U-400`)**:
   $$\dot{m}_{\text{Air}} + \dot{m}_{\text{Fuel}} + \dot{m}_{\text{NH}_3,\text{aq}} = 256{,}860.000 + 5{,}220.108 + 42.000 = 262{,}122.108\text{ kg/h} = \dot{m}_{\text{Stack}} \quad (\varepsilon_{\text{rel}} = 0.0 < 10^{-15})$$
3. **Steam, Condensate & Boiler Feedwater Cycle (`U-400` & `U-500`)**:
   $$\dot{m}_{\text{BFW}} = \dot{m}_{\text{HP Steam}} + \dot{m}_{\text{LP Steam}} + \dot{m}_{\text{Blowdown}} = 35{,}487.0 + 6{,}500.0 + 839.7 = 42{,}826.7\text{ kg/h} \quad (\varepsilon_{\text{rel}} = 0.0 < 10^{-15})$$

### 2.2 Master 20-Stream Schedule

| Stream | Unit | Stream Description | Phase | Temp (°C) | Press (barg) | Mass Flow (kg/h) | MW (kg/kmol) | Vapor Frac |
|---|---|---|---|---|---|---|---|---|
| **101** | U-100 | LNG Marine/Tanker Unloading to TK-1001A/B | Liquid (Cryo) | -162.0 | 0.25 | 5,220.000 | 17.50 | 0.000 |
| **102** | U-100 | Tank Boil-Off Gas (BOG) to K-1001 | Vapor (Cryo) | -145.0 | 0.22 | 468.750 | 16.15 | 1.000 |
| **103** | U-100 | Compressed BOG to Recondenser V-1002 | Vapor | -48.0 | 8.50 | 468.750 | 16.15 | 1.000 |
| **104** | U-100 | In-Tank Pump P-1001A Subcooled LNG Discharge | Liquid (Cryo) | -161.2 | 8.50 | 5,220.000 | 17.50 | 0.000 |
| **201** | U-200 | HP Booster Pump P-2001A Cryogenic LNG to ORV | Supercritical/Liquid | -159.5 | 38.00 | 5,220.000 | 17.50 | 0.000 |
| **202** | U-200 | ORV E-2001A Regasified Natural Gas Outlet | Vapor | 20.0 | 37.00 | 5,220.000 | 17.50 | 1.000 |
| **203** | U-200 | Odorized Natural Gas Sendout from M-2001 | Vapor | 20.0 | 36.50 | 5,220.108 | 17.50 | 1.000 |
| **301** | U-300 | Filtered Gas from Coalescer F-3001A | Vapor | 19.8 | 36.20 | 5,220.108 | 17.50 | 1.000 |
| **302** | U-300 | Superheated GTG Fuel Gas from E-3001 | Vapor | 57.2 | 35.80 | 5,220.108 | 17.50 | 1.000 |
| **303** | U-300 | Regulated Clean Fuel Gas to GT-4001 Skid | Vapor | 55.0 | 32.00 | 5,220.108 | 17.50 | 1.000 |
| **401** | U-400 | Filtered Ambient Combustion Air to GT-4001 | Gas | 32.0 | 0.00 | 256,860.000 | 28.85 | 1.000 |
| **402** | U-400 | GT-4001 Exhaust Flue Gas to HRSG-4001 | Gas | 542.1 | 0.025 | 262,080.108 | 28.42 | 1.000 |
| **403** | U-400 | Treated Stack Flue Gas at STK-4001 ($<9\text{ ppm }\text{NO}_x$) | Gas | 118.0 | 0.00 | 262,122.108 | 28.41 | 1.000 |
| **404** | U-400 | HP Superheated Main Steam to ST-5001 | Steam | 400.0 | 45.00 | 35,487.000 | 18.015 | 1.000 |
| **405** | U-400 | LP Process & Pegging Steam to DA-5001 / E-3001 | Steam | 165.0 | 4.50 | 6,500.000 | 18.015 | 1.000 |
| **501** | U-500 | ST-5001 Wet Exhaust Steam to Condenser E-5001 | Two-Phase Steam | 41.5 | -0.933 | 35,487.000 | 18.015 | 0.880 |
| **502** | U-500 | Vacuum Condensate from P-5001A to Deaerator | Liquid | 42.0 | 4.50 | 35,487.000 | 18.015 | 0.000 |
| **503** | U-500 | HP Deaerated BFW from P-5002A to HRSG-4001 | Liquid | 108.0 | 55.00 | 42,826.700 | 18.015 | 0.000 |
| **601** | U-600 | Seawater Intake Supply from P-6001A/B | Liquid | 25.0 | 4.50 | 4,928,302.500 | 18.60 | 0.000 |
| **602** | U-600 | Demineralized Water Makeup from PKG-6002 | Liquid | 25.0 | 3.50 | 839.700 | 18.015 | 0.000 |

---

## 3. Chemical, Catalyst, Adsorbent & Water Treatment Specification

| ID | Chemical / Catalyst Name | Chemical Formula | CAS Number | Target Unit / Equip | Initial Charge | Continuous Rate | Engineering Function |
|---|---|---|---|---|---|---|---|
| **CHEM-OD-01** | Tetrahydrothiophene (THT) Odorant | $\text{C}_4\text{H}_8\text{S}$ | `110-01-0` | U-200 (`PKG-2001`) | 1.50 t | 0.108 kg/h ($15.3\text{ mg/Sm}^3$) | Olfactory leak detection at $\le 20\%$ LEL per ISO 13734 & NFPA 59A |
| **CHEM-HTF-01** | Inhibited Ethylene Glycol / Water (45 wt% MEG) | $\text{C}_2\text{H}_6\text{O}_2 + \text{H}_2\text{O}$ | `107-21-1` | U-200 (`E-2002`) | 18.00 t | Closed Loop | Non-freezing ($-30\ ^\circ\text{C}$) intermediate thermal bath for backup LNG vaporization |
| **CAT-SCR-01** | Vanadia-Tungsta-Titania SCR Catalyst | $\text{V}_2\text{O}_5\text{-WO}_3/\text{TiO}_2$ | `1314-62-1` | U-400 (`SCR-4001`) | 8.50 t | 5-yr life | Selective Catalytic Reduction of $\text{NO}_x$ from $25\text{ ppmvd}$ to $<9.0\text{ ppmvd}$ at $340\ ^\circ\text{C}$ |
| **CAT-CO-01** | Precious Metal CO / VOC Oxidation Catalyst | $\text{Pt-Pd}/\gamma\text{-Al}_2\text{O}_3$ | `7440-06-4` | U-400 (`HRSG-4001`) | 2.20 t | 6-yr life | Oxidizes CO and unburned hydrocarbons to $<10.0\text{ ppmvd}$ stack CO |
| **CHEM-SCR-02** | Aqueous Ammonia Solution (19 wt% $\text{NH}_3$) | $\text{NH}_4\text{OH}$ | `1336-21-6` | U-400 (`PKG-4001`) | 15.00 t | 42.0 kg/h | Vaporized into SCR Ammonia Injection Grid (AIG) for DeNOx reaction |
| **ADS-IA-01** | Activated Alumina Desiccant | $\gamma\text{-Al}_2\text{O}_3$ | `1344-28-1` | U-600 (`PKG-6003`) | 3.20 t | 4-yr life | Dries plant instrument air to $\le -40\ ^\circ\text{C}$ pressure dew point (ISA-7.0.01) |
| **ADS-N2-01** | Carbon Molecular Sieve (CMS-3A) | $\text{C}$ (Microporous) | `7440-44-0` | U-600 (`PKG-6003`) | 4.80 t | 8-yr life | PSA generation of $99.99\%\ \text{N}_2$ ($350\text{ Nm}^3\text{/h}$) for cryogenic purge & DGS seals |
| **CHEM-BFW-01** | Diethylhydroxylamine (DEHA) Oxygen Scavenger | $(\text{C}_2\text{H}_5)_2\text{NOH}$ | `3710-84-7` | U-500 (`DA-5001`) | 0.40 t | 0.0032 kg/h ($25\text{ ppb}$) | Scavenges residual $\text{O}_2 < 5\text{ ppb}$ and passivates steel to $\text{Fe}_3\text{O}_4$ magnetite |
| **CHEM-BFW-02** | Neutralizing Amine (Morpholine/Cyclohexylamine) | $\text{C}_4\text{H}_9\text{NO} + \text{C}_6\text{H}_{13}\text{N}$ | `110-91-8` | U-500 (`DA-5001`) | 1.20 t | 0.197 kg/h ($4.5\text{ ppm}$) | Maintains steam/condensate pH $9.2\text{--}9.6$ to prevent FAC in HRSG economizer bends |
| **CHEM-BFW-03** | Trisodium Phosphate (Coordinated Phosphate) | $\text{Na}_3\text{PO}_4 \cdot 12\text{H}_2\text{O}$ | `7601-54-9` | U-400 (`HRSG-4001`) | 1.00 t | 0.150 kg/h ($3.5\text{ ppm}$) | Buffers HP/LP drum water pH ($9.1\text{--}9.5$) against scale and acid attack |
| **CHEM-CW-01** | Sodium Hypochlorite (Electrochlorination) | $\text{NaOCl}$ | `7681-52-9` | U-600 (`PKG-6001`) | 0.50 t | 7.20 kg/h ($1.5\text{ ppm}$) | Prevents marine biofouling in seawater intake, ORV tubes, and surface condenser |
| **CHEM-RO-01** | SWRO Phosphonate Antiscalant & SMBS | $\text{ATMP} + \text{Na}_2\text{S}_2\text{O}_5$ | `6419-19-8` | U-600 (`PKG-6002`) | 0.80 t | 0.045 kg/h ($3.0\text{ ppm}$) | Dechlorinates feedwater and prevents $\text{CaCO}_3/\text{CaSO}_4$ scaling on RO membranes |
| **CHEM-LUB-01** | Synthetic PAO Turbine Lube & EHC Oil (ISO VG 32) | $\text{PAO} + \text{Phosphate Ester}$ | `68037-01-4` | U-400/500 (`GT/ST`) | 14.50 t | Closed Loop | Bearing lubrication and high-pressure hydraulic governor actuation per API 614 |

---

## 4. Piping Material Specifications (ASME B31.3 & ASME B31.1)

| Piping Class | Rating | Design P / T | Base Metallurgy | Corrosion Allowance | NDE & Pressure Testing | Primary Service |
|---|---|---|---|---|---|---|
| **150L** | Class 150 | $19.6\text{ barg}$ / $-196$ to $+65\ ^\circ\text{C}$ | ASTM A312 TP304L / TP316L | $0.0\text{ mm}$ | $100\%$ RT; Pneumatic $1.1 \times P_d$ ($\text{N}_2$) | LNG Unloading, Storage, Primary VS6 Pumps & Cold BOG |
| **600L** | Class 600 | $55.0\text{ barg}$ / $-162$ to $+65\ ^\circ\text{C}$ | ASTM A312 TP316L Sch 80S/160 | $0.0\text{ mm}$ | $100\%$ RT + PT; Pneumatic $1.1 \times P_d$ | HP Cryogenic LNG Booster Discharge to ORV & SCV |
| **300FG** | Class 300 | $45.0\text{ barg}$ / $-29$ to $+120\ ^\circ\text{C}$ | A106 Gr B / Pickled TP316L (post-filter) | $1.5\text{ mm}$ | $20\%$ RT ($100\%$ GT hookup); Hydro $1.5 \times P_d$ | Regasified Natural Gas, Odorized & Superheated GTG Fuel |
| **600HS** | Class 600 | $52.0\text{ barg}$ / $+20$ to $+425\ ^\circ\text{C}$ | ASTM A335 Gr P11 ($1.25\text{Cr-}0.5\text{Mo}$) Sch 80 | $1.5\text{ mm}$ | $100\%$ RT + MT + PWHT (ASME B31.1); Hydro $1.5 \times P_d$ | HP Superheated Main Steam (`HRSG-4001` to `ST-5001`) |
| **150LS** | Class 150 | $10.0\text{ barg}$ / $0$ to $+200\ ^\circ\text{C}$ | ASTM A106 Gr B Sch 40 | $1.5\text{ mm}$ | $10\%$ RT; Hydrostatic $1.5 \times P_d$ | LP Process/Pegging Steam & Condensate Return |
| **600BFW** | Class 600 | $65.0\text{ barg}$ / $0$ to $+160\ ^\circ\text{C}$ | ASTM A106 Gr C / A335 P11 (FAC resistant) | $1.5\text{ mm}$ | $100\%$ RT on butt welds; Hydrostatic $1.5 \times P_d$ | High-Pressure Deaerated Boiler Feedwater (`P-5002A/B`) |
| **150SW** | Class 150 | $10.0\text{ barg}$ / $+5$ to $+45\ ^\circ\text{C}$ | 25% Cr Super Duplex UNS S32750 ($\text{PREN} \ge 42$) | $0.0\text{ mm}$ | $10\%$ RT + $100\%$ Visual; Hydrostatic $1.5 \times P_d$ | Seawater Cooling & ORV Heating Water |
| **150FL** | Class 150 | $15.0\text{ barg}$ / $-196$ to $+200\ ^\circ\text{C}$ | TP304L (Cold Flare) / A106 Gr B (Warm Flare) | $0.0 / 1.5\text{ mm}$ | $100\%$ RT (Cold) / $20\%$ RT (Warm); Pneumatic | API 521 Cold Dry & Warm Fuel Gas Flare Headers |

---

## 5. Safety Relief Valves (API 520 / API 526 / ASME Sec I)

| PSV Tag | Unit | Service | Set Press (barg) | Relieving Temp (°C) | Rate (kg/h) | Required Area ($\text{mm}^2$) | API 526 Orifice | Destination |
|---|---|---|---|---|---|---|---|---|
| **PSV-1001** | U-100 | `TK-1001A/B` Rollover & Fire Vapor Relief | 3.5 | -158.0 | 8,500 | 1,636.8 | `L` ($1{,}841\text{ mm}^2$) | Cold Dry Flare `FL-6001` |
| **PSV-2001** | U-200 | `E-2001A/B` Blocked Outlet Thermal Expansion | 40.4 | -120.0 | 6,500 | 130.9 | `F` ($198\text{ mm}^2$) | Cold Dry Flare `FL-6001` |
| **PSV-3001** | U-300 | `V-3001` Blocked Outlet / `PCV-3001` Fail-Open | 40.9 | 55.0 | 6,200 | 218.9 | `G` ($325\text{ mm}^2$) | Warm Fuel Gas Flare `FL-6002` |
| **PSV-4001** | U-400 | `HRSG-4001` HP Steam Drum (ASME Sec I) | 50.0 | 405.0 | 36,945.4 | 1,627.4 | `L` ($1{,}841\text{ mm}^2$) | Atmospheric Silenced Vent |
| **PSV-5001** | U-500 | `DA-5001` LP Pegging Steam Fail-Open | 3.5 | 148.0 | 7,030.4 | 2,669.7 | `N` ($2{,}800\text{ mm}^2$) | Atmospheric Safe Roof Vent |

---

## 6. Electrical Single-Line Architecture (IEC 60909) & NFPA 59A Plot Plan

- **Generation & Grid Export (`ELECTRICAL_SINGLE_LINE_DIAGRAM.svg`)**: `GT-4001` ($24.20\text{ MWe}$) and `ST-5001` ($8.80\text{ MWe}$) synchronize onto `BUS-11KV` ($I_k'' = 40.14\text{ kA}$, $i_p = 107.06\text{ kA}$, $I_b = 33.78\text{ kA}$), exporting $31.65\text{ MWe}$ via a $45\text{ MVA}$ ONAN/ONAF $11/110\text{ kV}$ step-up transformer (`GSU`, $u_k = 10\%$) to `BUS-110KV` ($I_k'' = 13.26\text{ kA}$). Plant auxiliary load (`ElectricalLoadList`) totals **$1.35\text{ MWe}$ running** ($2.16\text{ MWe}$ connected) across `BUS-6.6KV` ($I_k'' = 4.30\text{ kA}$, $6.6\text{ kV}$ `P-6001A/B` seawater MV drives) and `BUS-400V` ($I_k'' = 50.10\text{ kA}$, `P-2001A/B` / `P-5002A/B` LV-400V drives).
- **Plot Plan Separation Audit (`PLANT_PLOT_PLAN.svg`)**: 28 unit-pair clearances audited against NFPA 59A, API 521, and CCPS guidelines with **0 violations** (LNG tank boundary clearance $= 230\text{ m}$, tank-to-flare $= 140\text{ m}$, CCR-to-tank $= 382\text{ m}$).

---

## 7. Generated Deliverable Artifacts (`output/lng_ccpp_33mw_feed/`)

Running `node scripts/generate_lng_ccpp_33mw_feed.js` deterministically generates all 23 multi-discipline engineering deliverables:
1. `PID_SHEET_01_UNIT100.svg` — Unit 100 LNG Unloading, Storage & BOG Recondensation P&ID
2. `PID_SHEET_02_UNIT200.svg` — Unit 200 HP LNG Pumping, ORV/SCV Regasification & Odorization P&ID
3. `PID_SHEET_03_UNIT300.svg` — Unit 300 GTG Fuel Gas Filtration, Superheating & Regulation P&ID
4. `PID_SHEET_04_UNIT400.svg` — Unit 400 Gas Turbine Generator ($24.20\text{ MWe}$) & HRSG with SCR P&ID
5. `PID_SHEET_05_UNIT500.svg` — Unit 500 Steam Turbine Generator ($8.80\text{ MWe}$), Condenser & BFW P&ID
6. `PID_SHEET_06_UNIT600.svg` — Unit 600 Plant Utilities, Seawater Cooling & Dual Flare P&ID
7. `ILD_AI_FT2001.svg` — ISA-5.4 Analog Input Loop Diagram (`200-FT-2001` Custody Ultrasonic Flow Meter via `200-JB-01`)
8. `ILD_AO_TCV3001.svg` — ISA-5.4 Analog Output Loop Diagram (`300-TCV-3001` Fuel Superheater Control Valve via `300-JB-01`)
9. `ILD_SIS_ESDV2001.svg` — ISA-5.4 SIS Digital Output Loop Diagram (`200-ESDV-2001` SIL-3 Low-Low Temp Brittle Fracture Trip)
10. `ESD_CAUSE_EFFECT_MATRIX.svg` & `ESD_CAUSE_EFFECT_MATRIX.csv` — IEC 61511 Cause & Effect Matrix
11. `ELECTRICAL_SINGLE_LINE_DIAGRAM.svg` — $11\text{ kV}$ Generation / $110\text{ kV}$ Grid Export Single-Line Diagram
12. `PLANT_PLOT_PLAN.svg` — Scaled Plant Plot Plan & NFPA 59A Separation Audit
13. `CCPP_33MW_MASTER_EQUIPMENT_LIST.csv` — 39 Tagged Equipment Items with Dry/Oper/Test Weights & Drivers
14. `CCPP_33MW_MASTER_LINE_LIST.csv` — 63 Sized Piping Lines across Units 100–600
15. `CCPP_33MW_MASTER_VALVE_SCHEDULE.csv` — 49 Tagged Manual, Control, Check, ESDV & Safety Relief Valves
16. `CCPP_33MW_CHEMICAL_CATALYST_SCHEDULE.csv` — 13 Plant Chemicals, Catalysts, Adsorbents & Treatment Fluids
17. `CCPP_33MW_HMB_STREAM_TABLE.csv` — 20-Stream Heat & Material Balance Table
18. `CCPP_33MW_EQUIPMENT_DATASHEETS.md` — 14 API / TEMA / ASME / ISO Equipment Datasheets
19. `DOCUMENT_REGISTER.csv`, `FEED_PACKAGE_DOSSIER.md`, `FEED_PACKAGE_DOSSIER.html`, `FEED_PACKAGE_MODEL.json`
