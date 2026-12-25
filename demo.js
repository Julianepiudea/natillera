// Datos inventados para ver cómo funciona la natillera antes de conectarla. Ningún nombre es real.
window.NATILLERA_SEED = (() => {
  const nombres = ['Rosa Ángel', 'Hernán Pulgarín', 'Luz Dary Ceballos', 'Fabio Restrepo', 'Gloria Ospina', 'Wilson Arango',
    'Marta Lucía Giraldo', 'Óscar Henao', 'Beatriz Montoya', 'Jairo Cardona', 'Nelly Agudelo', 'Arley Zuluaga'];
  const socios = nombres.map((nombre, i) => ({ id: 'd' + (i + 1), numero: i + 1, nombre, telefono: '', pin: String(i + 1).padStart(4, '0'), activo: true, intereses: 0, cuota: i % 4 === 1 ? 50000 : 0, tasa: i === 3 ? 3 : null }));
  const meses = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'];
  const aportes = [];
  socios.forEach((s, i) => meses.forEach((m, j) => {
    if ((i + j) % 7 === 3 || (j === 5 && i % 3 === 0)) return; // algunos meses sin aporte
    aportes.push({ id: `da${i}-${j}`, socioId: s.id, periodo: m, fecha: `${m}-0${1 + (i % 8)}`, valor: i % 4 === 1 ? 50000 : 100000 });
  }));
  const prestamos = [
    { id: 'dp1', tipo: 'socio', socioId: 'd2', prestatario: '', codeudorId: 'd5', fecha: '2026-10-05', primeraCuota: '2026-11-05', valor: 600000, tasa: 5, nCuotas: 4, periodicidad: 'mensual', interesTotal: 120000, pagos: [{ id: 'dg1', fecha: '2026-11-05', valor: 180000, nota: '' }], nota: '' },
    { id: 'dp2', tipo: 'particular', socioId: null, prestatario: 'Edilma Vásquez', codeudorId: 'd1', fecha: '2026-09-20', primeraCuota: '2026-10-05', valor: 300000, tasa: 10, nCuotas: 4, periodicidad: 'quincenal', interesTotal: 60000, pagos: [{ id: 'dg2', fecha: '2026-10-05', valor: 90000, nota: 'Por Nequi' }], nota: '' }
  ];
  const actividades = [{
    id: 'dact', nombre: 'Rifa de navidad', fecha: '2026-12-20', valorUnitario: 10000, costo: 150000,
    participantes: socios.slice(0, 8).map((s, i) => ({ id: 'dr' + i, nombre: s.nombre, socioId: s.id, responsable: '', cantidad: 2 + (i % 3), valor: null, abonos: i % 3 ? [{ valor: 20000, fecha: '2026-12-01' }] : [] }))
  }];
  return {
    version: 1,
    config: {
      nombre: 'Natillera', cicloInicio: '2026-07', meses: 12, entrega: '2027-06-30', cuotaMensual: 100000,
      tasaSocio: 5, tasaParticular: 10, plazoMax: 6,
      condiciones: ['Interés para socios: 5 % mensual.', 'Interés para particulares: 10 % mensual.', 'Plazo máximo: 6 cuotas.', 'Todo préstamo a un particular necesita un socio que responda por él.'],
      caja: { efectivo: 120000, banco: aportes.reduce((t, x) => t + x.valor, 0) + 45000 - 675000 - 120000, bancoNombre: 'Cuenta de ahorros' }, adminPin: '1234'
    },
    socios, aportes, prestamos, actividades
  };
})();
