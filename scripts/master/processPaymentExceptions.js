import {processExceptions} from '../../src/phase1/paymentService.js';
import {sequelize} from '../../src/models/index.js';
try{console.log(await processExceptions());}catch(e){console.error(e.message);process.exitCode=1;}finally{await sequelize.close();}
