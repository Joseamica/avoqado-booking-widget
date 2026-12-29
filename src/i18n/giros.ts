/**
 * hz:3b3000c9:D1: los textos de clases se escribieron para un estudio de ejercicio («Coach», «Pagas en el estudio», «lesión, embarazo…»;
 * diseño del 27-nov, y ahí se quedan). Un taller de una estética, una tienda o un restaurante lee éstos, con las palabras del panel
 * («Instructor», «Clase / Taller»). `giros.test.ts` no deja pasar uno nuevo que hable como estudio sin su par aquí.
 */
const DE_EJERCICIO = ['FITNESS', 'FITNESS_STUDIO']

const OTROS_GIROS: Record<'en' | 'es', Record<string, string>> = {
  es: {
    'manage.expiredAskStudio': 'Para cambiarla, escríbele al negocio.',
    'manage.expiredAskStudioPhone': 'Para cambiarla, escríbele al negocio al {{phone}}.',
    'classList.title': 'Próximas clases y talleres',
    'classList.emptySubtitle': 'Vuelve pronto o contacta al negocio para confirmar próximas fechas.',
    'classList.emptyContact': 'Contactar al negocio',
    'classList.filterInstructorShort': 'Instructor',
    'landing.classesTitle': 'Clases y talleres',
    'portal.nameLockedUnlimited': 'Tu nombre está ligado a tu Ilimitado. Para corregirlo, pídeselo al negocio.',
    'reservaClases.claseSuelta': '{{precio}} · por persona',
    'reservaClases.portada.clases': 'Clases y talleres',
    'reservaClases.portada.ayudaClases': 'En grupo, con fecha y hora fijas',
    'reservaClases.politica.escribele': 'Para cancelar, contacta al negocio.',
    'reservaClases.politica.yaNoEnLinea': 'Esta clase ya no se puede cancelar en línea. Si necesitas cancelar, contacta al negocio.',
    'reservaClases.detalle.coach': 'Instructor',
    'reservaClases.mapa.frente': 'Frente',
    'reservaClases.mapa.frenteCon': 'Frente · {{coach}}',
    'reservaClases.confirmar.clase': 'Clase / Taller',
    'reservaClases.confirmar.coach': 'Instructor',
    'reservaClases.confirmar.enElEstudio': 'Pagas al llegar',
    'reservaClases.confirmar.enElEstudioOpcion': 'Pagar al llegar',
    'reservaClases.confirmar.aPagarEnElEstudio': 'A pagar al llegar',
    'reservaClases.confirmar.agregarNota': 'Agregar una nota',
    'reservaClases.confirmar.nota': 'Algo que debamos saber (alergias, accesibilidad…)',
    'reservaClases.revisar.quedoPorAprobar': 'Tu reserva quedó y espera la aprobación del negocio',
    'reservaClases.revisar.invitadaEscribe': 'Escríbele al negocio antes de intentar de nuevo, para no apartar dos lugares.',
    'reservaClases.revisar.escribir': 'Escribir al negocio',
    'reservaClases.listo.enElEstudio': 'Pagas {{monto}} al llegar',
  },
  en: {
    'manage.expiredAskStudio': 'To move it, contact the business.',
    'manage.expiredAskStudioPhone': 'To move it, contact the business at {{phone}}.',
    'classList.title': 'Upcoming classes and workshops',
    'classList.emptySubtitle': 'Check back soon or contact the business for upcoming dates.',
    'classList.emptyContact': 'Contact the business',
    'classList.filterInstructorShort': 'Instructor',
    'landing.classesTitle': 'Classes and workshops',
    'portal.nameLockedUnlimited': 'Your name is tied to your unlimited pass. To correct it, ask the business.',
    'reservaClases.claseSuelta': '{{precio}} · per person',
    'reservaClases.portada.clases': 'Classes and workshops',
    'reservaClases.portada.ayudaClases': 'In a group, on a set date and time',
    'reservaClases.politica.escribele': 'To cancel, contact the business.',
    'reservaClases.politica.yaNoEnLinea': 'This class can no longer be cancelled online. If you need to cancel, contact the business.',
    'reservaClases.detalle.coach': 'Instructor',
    'reservaClases.mapa.frente': 'Front',
    'reservaClases.mapa.frenteCon': 'Front · {{coach}}',
    'reservaClases.confirmar.clase': 'Class / Workshop',
    'reservaClases.confirmar.coach': 'Instructor',
    'reservaClases.confirmar.enElEstudio': 'You pay when you arrive',
    'reservaClases.confirmar.enElEstudioOpcion': 'Pay when you arrive',
    'reservaClases.confirmar.aPagarEnElEstudio': 'Due when you arrive',
    'reservaClases.confirmar.agregarNota': 'Add a note',
    'reservaClases.confirmar.nota': 'Anything we should know (allergies, accessibility…)',
    'reservaClases.revisar.quedoPorAprobar': "Your booking went through and is waiting for the business's approval",
    'reservaClases.revisar.invitadaEscribe': "Message the business before trying again, so you don't reserve two spots.",
    'reservaClases.revisar.escribir': 'Message the business',
    'reservaClases.listo.enElEstudio': 'You pay {{monto}} when you arrive',
  },
}

/** Los textos que cambian en ese giro; ninguno si es un estudio de ejercicio o si el giro no se sabe. */
export const textosDelGiro = (locale: 'en' | 'es', giro?: string): Record<string, string> =>
  !giro || DE_EJERCICIO.includes(giro) ? {} : OTROS_GIROS[locale] ?? OTROS_GIROS.es
