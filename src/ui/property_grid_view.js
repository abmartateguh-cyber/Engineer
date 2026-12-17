'use strict';

(function attachPropertyGridView(global) {
  function createPropertyGridElements(doc, props, is3D = true) {
    if (!doc || typeof doc.createElement !== 'function' || !props || typeof props !== 'object') return [];

    const create = (tagName, className, text) => {
      const element = doc.createElement(tagName);
      if (className) element.className = className;
      if (text !== undefined) element.textContent = String(text);
      return element;
    };

    const setAttributes = (element, attributes) => {
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
      return element;
    };

    const displayNumber = (value) => (Number.isFinite(value) ? String(value) : '');
    const posX = displayNumber(is3D ? props.position?.x : props.x);
    const posY = displayNumber(is3D ? props.position?.y : props.y);
    const posZ = displayNumber(props.position?.z);
    const width = displayNumber(props.w);
    const height = displayNumber(props.h);
    const hasDimensions =
      props.dimensions &&
      [props.dimensions.width, props.dimensions.height, props.dimensions.depth].every(Number.isFinite);
    const dimensions = hasDimensions
      ? `${props.dimensions.width} x ${props.dimensions.height} x ${props.dimensions.depth}`
      : 'Unavailable';

    const makeInput = (type, id, value, extra = {}) => {
      const input = create('input');
      input.type = type;
      input.id = id;
      input.value = String(value);
      for (const [key, item] of Object.entries(extra)) input[key] = item;
      return input;
    };

    const makePositionRow = (axis, label, value) => {
      const inputId = `prop-input-pos-${axis}`;
      const axisUpper = String(axis).toUpperCase();
      const row = create('div', 'prop-grid-row');
      const labelEl = create('label', '', label);
      labelEl.setAttribute('for', inputId);
      row.appendChild(labelEl);
      const group = create('div', 'prop-input-group');
      const decrement = setAttributes(create('button', 'prop-step-btn', '−'), {
        type: 'button',
        'aria-label': `Decrease Position ${axisUpper}`,
        'data-axis': axis,
        'data-dir': '-1'
      });
      const input = makeInput('number', inputId, value, { step: '0.5' });
      const increment = setAttributes(create('button', 'prop-step-btn', '+'), {
        type: 'button',
        'aria-label': `Increase Position ${axisUpper}`,
        'data-axis': axis,
        'data-dir': '1'
      });
      group.appendChild(decrement);
      group.appendChild(input);
      group.appendChild(increment);
      row.appendChild(group);
      return row;
    };

    const makeSection = (title) => {
      const section = create('div', 'prop-section');
      section.appendChild(create('div', 'prop-section-title', title));
      return section;
    };

    const ud = props.userData && typeof props.userData === 'object' ? props.userData : {};
    const firstNonEmptyString = (...candidates) => {
      for (const c of candidates) {
        if (typeof c === 'string' && c.length > 0) return c;
      }
      return '';
    };
    const resolvedMaterial = firstNonEmptyString(props.materialName, props.material, ud.materialName, ud.material);
    const partNumber = firstNonEmptyString(props.partNumber, ud.partNumber, props.componentId, ud.componentId) || null;
    const massKg = Number.isFinite(props.massKg) ? props.massKg : Number.isFinite(ud.massKg) ? ud.massKg : null;
    const ceaIsp =
      props.ispVacS ??
      props.ceaIspVacS ??
      props.ispVacuumS ??
      ud.ispVacS ??
      ud.ceaIspVacS ??
      ud.ispVacuumS ??
      props.performanceTelemetry?.ispVacuumS ??
      ud.performanceTelemetry?.ispVacuumS ??
      null;
    const ceaTc =
      props.TcK ??
      props.ceaTcK ??
      props.chamberTemperatureK ??
      ud.TcK ??
      ud.ceaTcK ??
      ud.chamberTemperatureK ??
      props.performanceTelemetry?.chamberTemperatureK ??
      ud.performanceTelemetry?.chamberTemperatureK ??
      null;
    const ceaCStar =
      props.cStarMS ??
      props.ceaCStarMS ??
      ud.cStarMS ??
      ud.ceaCStarMS ??
      props.performanceTelemetry?.cStarMS ??
      ud.performanceTelemetry?.cStarMS ??
      null;
    const bartzFlux =
      props.throatHeatFluxMWm2 ??
      props.bartzPeakHeatFluxMWm2 ??
      props.peakWallHeatFluxMWm2 ??
      ud.throatHeatFluxMWm2 ??
      ud.bartzPeakHeatFluxMWm2 ??
      ud.peakWallHeatFluxMWm2 ??
      props.performanceTelemetry?.bartzPeakHeatFluxMWm2 ??
      ud.performanceTelemetry?.bartzPeakHeatFluxMWm2 ??
      null;
    const shockSpacingM = props.shockCellSpacingM ?? ud.shockCellSpacingM ?? null;
    const planckEmittanceMWm2 = props.planckRadiantEmittanceMWm2 ?? ud.planckRadiantEmittanceMWm2 ?? null;
    const isEngineeringPart = Boolean(
      props.isEngineeringPart ||
      ud.isEngineeringPart ||
      partNumber ||
      massKg !== null ||
      ceaIsp !== null ||
      ceaTc !== null ||
      ceaCStar !== null ||
      bartzFlux !== null ||
      shockSpacingM !== null ||
      planckEmittanceMWm2 !== null
    );

    const header = create('div', 'prop-entity-header');
    const icon = create('div', 'prop-entity-icon');
    icon.appendChild(
      setAttributes(create('span', 'icon-slot'), {
        'data-omni-icon': is3D ? 'assembly' : 'studioEda',
        'data-icon-size': '16'
      })
    );
    const meta = create('div', 'prop-entity-meta');
    meta.appendChild(
      create('div', 'prop-entity-title', props.name || props.partName || ud.partName || partNumber || 'Component')
    );
    meta.appendChild(
      create(
        'div',
        'prop-entity-type',
        props.type || (partNumber ? `Engineering Part (${partNumber})` : is3D ? 'Solid 3D Body' : 'Schematic Cell')
      )
    );
    header.appendChild(icon);
    header.appendChild(meta);

    const transform = makeSection('Geometric Transform (Local Coordinates)');
    transform.appendChild(makePositionRow('x', 'Position X (mm)', posX));
    transform.appendChild(makePositionRow('y', 'Position Y (mm)', posY));
    if (is3D) transform.appendChild(makePositionRow('z', 'Position Z (mm)', posZ));

    const geometry = makeSection('Geometry and Property Data');
    if (is3D) {
      const materialRow = create('div', 'prop-grid-row');
      const materialLabel = create(
        'label',
        '',
        isEngineeringPart ? 'Engineering Material Specification' : 'Material label (display only)'
      );
      materialLabel.setAttribute('for', 'prop-input-material-label');
      const materialInputWrap = create('div', 'prop-input-wrap');
      materialInputWrap.appendChild(
        makeInput('text', 'prop-input-material-label', String(resolvedMaterial), { maxLength: 120 })
      );
      materialRow.appendChild(materialLabel);
      materialRow.appendChild(materialInputWrap);
      geometry.appendChild(materialRow);

      const disclosure = create('div', 'prop-grid-row');
      disclosure.appendChild(
        create(
          'span',
          'prop-dims-pill',
          isEngineeringPart
            ? 'Watertight B-Rep solid mesh; tetrahedral mass & multiphysics telemetry attached.'
            : 'Label only; no material properties or source verification are attached.'
        )
      );
      geometry.appendChild(disclosure);

      const boundsRow = create('div', 'prop-grid-row');
      boundsRow.appendChild(create('label', '', 'Visual bounds (mm)'));
      boundsRow.appendChild(create('div', 'prop-dims-pill', dimensions));
      geometry.appendChild(boundsRow);
    } else {
      const row = create('div', 'prop-grid-row');
      const whLabel = create('label', '', 'Width / Height');
      whLabel.setAttribute('for', 'prop-input-w');
      row.appendChild(whLabel);
      const group = create('div', 'prop-input-group');
      const widthInput = setAttributes(makeInput('number', 'prop-input-w', width, { className: 'pgrid-field-half' }), {
        'aria-label': 'Width'
      });
      const heightInput = setAttributes(
        makeInput('number', 'prop-input-h', height, { className: 'pgrid-field-half' }),
        { 'aria-label': 'Height' }
      );
      group.appendChild(widthInput);
      group.appendChild(heightInput);
      row.appendChild(group);
      geometry.appendChild(row);
    }

    const elements = [header, transform, geometry];

    if (isEngineeringPart) {
      const telemetrySection = makeSection('Engineering Part & Multiphysics Telemetry');
      telemetrySection.className = 'prop-section pgrid-telemetry-section';
      const addTelemetryRow = (label, valueText, id) => {
        const row = create('div', 'prop-grid-row');
        row.appendChild(create('label', '', label));
        const pill = create('div', 'prop-dims-pill', valueText);
        if (id) pill.id = id;
        row.appendChild(pill);
        telemetrySection.appendChild(row);
      };
      if (partNumber) addTelemetryRow('Part Number', String(partNumber), 'prop-telemetry-part-number');
      if (resolvedMaterial) addTelemetryRow('Material', String(resolvedMaterial), 'prop-telemetry-material');
      if (massKg !== null) addTelemetryRow('Dry Mass', `${massKg} kg`, 'prop-telemetry-mass-kg');
      if (ceaIsp !== null) addTelemetryRow('CEA Isp (vac)', `${ceaIsp} s`, 'prop-telemetry-cea-isp');
      if (ceaTc !== null) addTelemetryRow('CEA Chamber Temp (Tc)', `${ceaTc} K`, 'prop-telemetry-cea-tc');
      if (ceaCStar !== null)
        addTelemetryRow('CEA Characteristic Velocity (c*)', `${ceaCStar} m/s`, 'prop-telemetry-cea-cstar');
      if (bartzFlux !== null) {
        addTelemetryRow('Bartz Peak Wall Heat Flux', `${bartzFlux} MW/m²`, 'prop-telemetry-bartz-flux');
      }
      if (shockSpacingM !== null) {
        addTelemetryRow('Mach Shock Cell Spacing (L_shock)', `${shockSpacingM} m`, 'prop-telemetry-shock-spacing');
      }
      if (planckEmittanceMWm2 !== null) {
        addTelemetryRow('Planck Radiant Emittance', `${planckEmittanceMWm2} MW/m²`, 'prop-telemetry-planck-emittance');
      }
      elements.push(telemetrySection);
    } else if (props.wbsId || ud.isNasaEntity) {
      const metadata = create('div', 'prop-section pgrid-metadata-section');
      const metadataTitle = create('div', 'pgrid-metadata-title', 'ILLUSTRATIVE MODEL METADATA');
      const metadataText = create(
        'div',
        'pgrid-metadata-text',
        'This geometry is not a source-verified aerospace subsystem record.'
      );
      const inspectButton = setAttributes(
        create('button', 'ribbon-btn pgrid-inspect-btn', 'View subsystem data availability'),
        { type: 'button' }
      );
      inspectButton.id = 'btn-inspect-wbs-entity';
      metadata.appendChild(metadataTitle);
      metadata.appendChild(metadataText);
      metadata.appendChild(inspectButton);
      elements.push(metadata);
    }

    const engineeringFields = [
      ['delay', 'Gate Delay', 'prop-input-delay'],
      ['net', 'Net / Bus', 'prop-input-net'],
      ['temp', 'Operating Temp', 'prop-input-temp'],
      ['press', 'Design Pressure', 'prop-input-press']
    ].filter(([key]) => props[key]);

    if (engineeringFields.length > 0) {
      const engineering = makeSection('Engineering Parameters');
      for (const [key, label, id] of engineeringFields) {
        const row = create('div', 'prop-grid-row');
        const labelEl = create('label', '', label);
        labelEl.setAttribute('for', id);
        row.appendChild(labelEl);
        row.appendChild(makeInput('text', id, String(props[key])));
        engineering.appendChild(row);
      }
      elements.push(engineering);
    }

    const actions = create('div', 'prop-section prop-actions-section');
    const applyBtn = setAttributes(create('button', 'prop-action-btn prop-btn-primary', 'Apply Changes'), {
      type: 'button'
    });
    applyBtn.id = 'btn-prop-apply';
    const deleteBtn = setAttributes(create('button', 'prop-action-btn prop-btn-danger', 'Delete Part'), {
      type: 'button'
    });
    deleteBtn.id = 'btn-prop-delete';
    actions.appendChild(applyBtn);
    actions.appendChild(deleteBtn);
    elements.push(actions);

    return elements;
  }

  function readOptionalNumberInput(input) {
    const raw = String(input?.value ?? '').trim();
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  const api = Object.freeze({ createPropertyGridElements, readOptionalNumberInput });
  if (global) global.OmniPropertyGridView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : window);
