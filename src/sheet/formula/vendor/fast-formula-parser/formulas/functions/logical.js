const FormulaError = require('../error');
const {FormulaHelpers, Types,} = require('../helpers');
const H = FormulaHelpers;

/**
 * Get the number of values that evaluate to true and false.
 * Cast Number and "TRUE", "FALSE" to boolean.
 * Ignore unrelated values.
 * @ignore
 * @param {any[]} params
 * @return {number[]}
 */
function getNumLogicalValue(params) {
    let numTrue = 0, numFalse = 0;
    H.flattenParams(params, null, true, val => {
        const type = typeof val;
        if (type === "string") {
            if (val === 'TRUE')
                val = true;
            else if (val === 'FALSE')
                val = false;
        } else if (type === "number")
            val = Boolean(val);

        if (typeof val === "boolean") {
            if (val === true)
                numTrue++;
            else
                numFalse++;
        }
    });
    return [numTrue, numFalse];
}

const LogicalFunctions = {
    AND: (...params) => {
        const [numTrue, numFalse] = getNumLogicalValue(params);

        // OR returns #VALUE! if no logical values are found.
        if (numTrue === 0 && numFalse === 0)
            return FormulaError.VALUE;

        return numTrue > 0 && numFalse === 0;
    },

    FALSE: () => {
        return false;
    },

    // Special
    IF: (context, logicalTest, valueIfTrue, valueIfFalse) => {
        // PearOffice: the test comes in as a reference; it was taken as TRUE
        // whatever was in the cell. A value left out is 0.
        if (logicalTest !== null) {
            const {val, isArray} = context.utils.extractRefValue(logicalTest);
            logicalTest = H.accept({value: val, isArray}, Types.BOOLEAN);
        }
        const chosen = logicalTest ? valueIfTrue : valueIfFalse;
        if (chosen === undefined)
            return logicalTest ? H.accept(chosen) : false;
        return chosen === null ? 0 : H.accept(chosen); // do not parse type
    },

    IFERROR: (value, valueIfError) => {
        return value.value instanceof FormulaError ? H.accept(valueIfError) : H.accept(value);
    },

    IFNA: function (value, valueIfNa) {
        if (arguments.length > 2)
            throw FormulaError.TOO_MANY_ARGS('IFNA');
        return FormulaError.NA.equals(value.value) ? H.accept(valueIfNa) : H.accept(value);
    },

    IFS: (...params) => {
        if (params.length % 2 !== 0)
            return new FormulaError('#N/A', 'IFS expects all arguments after position 0 to be in pairs.');

        for (let i = 0; i < params.length / 2; i++) {
            const logicalTest = H.accept(params[i * 2], Types.BOOLEAN);
            const valueIfTrue = H.accept(params[i * 2 + 1]);
            if (logicalTest)
                return valueIfTrue;
        }

        return FormulaError.NA;
    },

    NOT: (logical) => {
        logical = H.accept(logical, Types.BOOLEAN);
        return !logical;
    },

    OR: (...params) => {
        const [numTrue, numFalse] = getNumLogicalValue(params);

        // OR returns #VALUE! if no logical values are found.
        if (numTrue === 0 && numFalse === 0)
            return FormulaError.VALUE;

        return numTrue > 0;
    },

    SWITCH: (...params) => {

    },

    TRUE: () => {
        return true;
    },

    XOR: (...params) => {
        const [numTrue, numFalse] = getNumLogicalValue(params);

        // XOR returns #VALUE! if no logical values are found.
        if (numTrue === 0 && numFalse === 0)
            return FormulaError.VALUE;

        return numTrue % 2 === 1;
    },
};

module.exports = LogicalFunctions;
