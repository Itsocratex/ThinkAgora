import type { Subject, Topic, TopicPreparationContext } from '../types/catalog.types';

interface CatalogTopicRecord extends Topic {
  readonly subjectId: string;
  readonly preparation?: Omit<TopicPreparationContext, 'subject' | 'topic'>;
}

const VARIABLES_FUNDAMENTALS_CONTENT = `# Fundamentos de las variables en programación

## 1. ¿Por qué existen las variables?

Un programa necesita trabajar con información para representar situaciones, tomar decisiones y realizar tareas. Esta información puede incluir nombres, cantidades, estados o resultados que necesita utilizar en diferentes momentos.

Una variable permite asociar un nombre con un valor, de modo que el programa pueda identificar, consultar y actualizar información durante su ejecución.

Por ejemplo, una biblioteca necesita conocer cuántos libros están disponibles. En lugar de utilizar permanentemente una cantidad fija, el programa puede representar ese dato mediante una variable cuyo valor cambie cuando se preste o devuelva un libro.

El propósito de una variable no es únicamente realizar cálculos, sino representar información relevante para resolver un problema.

## 2. Identificador y valor

El identificador es el nombre mediante el cual el programa se refiere a una variable. El valor es la información asociada a ella en un momento determinado.

El nombre y el valor cumplen funciones diferentes. Una variable puede conservar su identificador aunque su valor cambie.

Por ejemplo, la variable librosDisponibles puede representar cantidades distintas a lo largo del día, sin necesidad de cambiar su nombre.

Los identificadores descriptivos ayudan a comprender qué representa cada dato. Dos variables también pueden contener el mismo valor y representar información diferente.

Una confusión frecuente consiste en pensar que una variable y su valor son exactamente lo mismo. El valor puede cambiar, mientras que el identificador permite seguir refiriéndose a la misma información.

## 3. Naturaleza y tipos de datos

No toda la información que utiliza un programa tiene el mismo significado.

Los datos numéricos permiten representar cantidades; las cadenas de texto permiten representar nombres, mensajes o identificadores textuales; y los valores booleanos representan estados o condiciones mediante dos valores lógicos.

La elección de una representación depende del significado del dato y de las operaciones que se necesiten realizar sobre él.

Por ejemplo, el número de identificación de un producto puede contener dígitos, pero no necesariamente representa una cantidad destinada a cálculos. En cambio, la cantidad de unidades disponibles sí representa información numérica.

Los lenguajes de programación establecen diferentes reglas para determinar, declarar y utilizar los tipos de datos.

## 4. Asignación e inicialización

Asignar consiste en establecer un valor asociado a una variable.

La inicialización permite disponer de un valor conocido antes de utilizarlo. Las reglas concretas de declaración e inicialización dependen del lenguaje de programación.

Asignar un valor no significa comprobar si dos cantidades son iguales. Una asignación modifica o establece información, mientras que una comparación comprueba una relación entre valores.

Comprender esta diferencia permite reconocer cuándo un programa está consultando información y cuándo está modificándola.

## 5. Reasignación y actualización de información

Una variable puede recibir un nuevo valor cuando las reglas del lenguaje y del programa permiten modificarla.

La reasignación permite que el programa represente cambios en la situación que está gestionando. Por ejemplo, actualizar la disponibilidad de un producto cuando se registra una venta.

La variable representa su valor vigente. No conserva automáticamente un historial de los valores anteriores.

Si el programa necesita conservar información anterior, debe representarla explícitamente mediante otro dato o utilizar un mecanismo apropiado de almacenamiento.

También es importante distinguir entre utilizar el valor de una variable y modificarlo. Consultar un dato no implica necesariamente cambiarlo.

## 6. Estado del programa e independencia de los datos

El conjunto de valores actuales de las variables contribuye a representar el estado de un programa en un momento determinado.

Diferentes variables pueden representar aspectos relacionados de una misma situación, sin que actualizar una implique actualizar automáticamente las demás.

Por ejemplo, un sistema puede conservar la cantidad disponible al comienzo del día y, de manera independiente, la cantidad disponible actualmente.

En un modelo introductorio de asignación de valores simples, como números, cadenas y booleanos, guardar el valor actual de una variable en otra permite conservar ese valor. Una modificación posterior de la primera no cambia automáticamente el valor guardado.

De manera similar, almacenar el resultado de un cálculo no implica que este se vuelva a calcular cada vez que cambian los datos originales.

El comportamiento de referencias, objetos y estructuras compuestas puede variar según el lenguaje y queda fuera del alcance de estos fundamentos.

## 7. Comprensión conceptual

Comprender las variables implica reconocer qué información necesita representar un programa, cómo identificarla, qué tipo de dato resulta adecuado, cuándo puede cambiar y por qué algunos valores necesitan conservarse de manera independiente.

Estas decisiones permiten construir una representación coherente de una situación antes de desarrollar instrucciones o algoritmos más complejos.

El estudio inicial de las variables debe establecer esta comprensión conceptual, que posteriormente servirá de base para aplicar operaciones, expresiones y estructuras de programación.`;

export const CATALOG_SUBJECTS: readonly Subject[] = [
  { id: 'sub_01', name: 'Programación' },
];

export const CATALOG_TOPICS: readonly CatalogTopicRecord[] = [
  {
    id: 'topic_01',
    subjectId: 'sub_01',
    name: 'Variables',
    description: '¿Cómo guarda y actualiza un programa un dato que cambia mientras se ejecuta?',
    preparation: {
      learningObjective: 'Comprender el propósito de las variables y distinguir cómo representan, almacenan y actualizan información, considerando el identificador, el valor, el tipo de dato, la asignación y el estado del programa mediante situaciones de razonamiento conceptual.',
      narrativeTheme: 'Básquet',
      predefinedNarrative: {
        title: 'El marcador de un partido de básquet',
        description: 'Eres responsable de registrar los datos de tu equipo durante un partido de básquet. En una pizarra anotas sus puntos y los actualizas conforme avanza el juego. Usaremos esta situación para reflexionar sobre cómo un programa guarda, consulta y cambia datos.',
      },
      questionCount: 6,
      optionsPerQuestion: 4,
      academicContext: {
        sources: [
          {
            sourceId: 'variables-001',
            content: VARIABLES_FUNDAMENTALS_CONTENT,
          },
        ],
      },
    },
  },
  {
    id: 'topic_02',
    subjectId: 'sub_01',
    name: 'Condicionales',
    description: '¿Cómo decide un programa qué camino tomar según una condición lógica?',
  },
  {
    id: 'topic_03',
    subjectId: 'sub_01',
    name: 'Bucles e interacción',
    description: '¿Cómo repite un programa un bloque de instrucciones sin duplicar código?',
  },
  {
    id: 'topic_04',
    subjectId: 'sub_01',
    name: 'Funciones y parámetros',
    description: '¿Cómo organizamos instrucciones reutilizables que reciben datos y devuelven un resultado?',
  },
];
